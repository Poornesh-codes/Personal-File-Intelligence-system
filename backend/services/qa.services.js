/**
 * Modular LLM Question-Answering Service
 * Grounded strictly in retrieved context chunks.
 */

const GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta";

// Default free-tier compatible model; can be overridden via GEMINI_MODEL env var
const DEFAULT_GEMINI_MODEL = "gemini-3.1-flash-lite";

class GeminiApiError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.name = "GeminiApiError";
    this.statusCode = statusCode;
  }
}

/**
 * Returns the configured Gemini model name from environment or default.
 */
function getConfiguredModel() {
  return (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim();
}

/**
 * Maps Gemini HTTP error statuses to safe, readable client messages.
 */
function mapGeminiError(status, apiMessage = "") {
  if (status === 429) {
    return new GeminiApiError(
      "AI usage limit reached for the configured Gemini model. Please try again later or configure another model with available free-tier quota.",
      429
    );
  }
  if (status === 403) {
    return new GeminiApiError(
      "AI service authentication or project permission failed. Please check the backend Gemini API configuration.",
      403
    );
  }
  if (status === 400 || status === 404) {
    return new GeminiApiError(
      "Invalid AI request or unsupported Gemini model configured.",
      400
    );
  }
  if (status >= 500) {
    return new GeminiApiError(
      "The AI service is temporarily unavailable. Please try again in a moment.",
      503
    );
  }
  return new GeminiApiError(
    apiMessage ? "AI service error occurred while generating response." : "Failed to generate AI response.",
    500
  );
}

/**
 * Calls Gemini generateContent using the configured model.
 * Does not repeatedly retry on zero-quota (429), permission (403), or invalid model (400) errors.
 */
async function callGeminiGenerate(systemInstruction, promptText) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiApiError("AI service is not configured on the server.", 500);
  }

  const model = getConfiguredModel();
  const url = `${GEMINI_API_URL}/models/${model}:generateContent?key=${apiKey}`;

  const payload = {
    contents: [
      {
        parts: [{ text: `${systemInstruction}\n\n${promptText}` }]
      }
    ],
    generationConfig: {
      temperature: 0.2, // Low temperature for high factual accuracy
      maxOutputTokens: 1024
    }
  };

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new GeminiApiError("Could not reach the AI service. Please try again later.", 503);
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw mapGeminiError(response.status, data.error?.message);
  }

  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new GeminiApiError("The AI model returned an empty response.", 500);
  }

  return text.trim();
}

/**
 * Answer a user question grounded STRICTLY in retrieved document chunks.
 * @param {string} question
 * @param {Array<{ document: object, chunkText: string, chunkIndex: number, relevanceScore: number }>} retrievedChunks
 * @returns {Promise<{ answer: string, sources: Array<{ documentId: string, documentName: string, chunkIndex: number, excerpt: string }> }>}
 */
async function answerQuestionWithContext(question, retrievedChunks) {
  if (!question || !question.trim()) {
    throw new GeminiApiError("A valid question is required.", 400);
  }

  // If no relevant chunks were retrieved
  if (!retrievedChunks || retrievedChunks.length === 0) {
    return {
      answer: "I could not find any relevant information in your uploaded documents to answer this question. Please ensure relevant documents have been uploaded and text extracted.",
      sources: []
    };
  }

  // Build context payload from chunks
  const formattedContext = retrievedChunks.map((chunk, index) => {
    const docName = chunk.document?.originalName || "Unknown Document";
    return `[Source ${index + 1} | File: "${docName}" | Chunk: ${chunk.chunkIndex}]:\n${chunk.chunkText}`;
  }).join("\n\n---\n\n");

  const systemInstruction = `You are FileMind, an AI document assistant that answers user questions based SOLELY and STRICTLY on the provided document excerpts.
CRITICAL RULES:
1. Ground your answer completely in the provided context below.
2. DO NOT make up facts or extrapolate beyond what is directly stated.
3. If the provided context does not contain enough information to fully or partially answer the question, explicitly state: "The uploaded documents do not contain sufficient information to answer this question."
4. Whenever referencing specific information, mention the source file name and chunk number if appropriate.`;

  const promptText = `CONTEXT FROM USER'S DOCUMENTS:\n\n${formattedContext}\n\nUSER QUESTION: ${question}\n\nANSWER:`;

  const rawAnswer = await callGeminiGenerate(systemInstruction, promptText);

  // Map sources for explicit UI citations and clickable document previews
  const sources = retrievedChunks.map(chunk => ({
    documentId: chunk.document?._id,
    documentName: chunk.document?.originalName || "Document",
    chunkIndex: chunk.chunkIndex,
    relevanceScore: chunk.relevanceScore,
    excerpt: chunk.chunkText.length > 220 ? chunk.chunkText.slice(0, 220) + "…" : chunk.chunkText
  }));

  return {
    answer: rawAnswer,
    sources
  };
}

module.exports = {
  answerQuestionWithContext,
  callGeminiGenerate,
  getConfiguredModel,
  mapGeminiError,
  GeminiApiError
};
