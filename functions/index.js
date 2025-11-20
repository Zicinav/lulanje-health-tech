const functions = require("firebase-functions");
const admin = require("firebase-admin");
const fetch = require("node-fetch");

admin.initializeApp();
const db = admin.firestore();

const OPENAI_KEY = functions.config().openai.key;

// --- Triage keywords for simple crisis check ---
const dangerWords = ["suicide", "kill myself", "ending my life"];

function checkForCrisis(message) {
  const text = message.toLowerCase();
  return dangerWords.some(word => text.includes(word));
}

// ---------------------
// CALLABLE FUNCTION
// ---------------------
exports.sendMessage = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Please login.");
  }

  const { sessionId, text } = data;
  const userId = context.auth.uid;

  // Store user message
  await db.collection("chatSessions")
    .doc(sessionId)
    .collection("messages")
    .add({
      sender: "user",
      text,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });

  // Crisis flag
  const crisis = checkForCrisis(text);

  if (crisis) {
    const warningMessage = 
      "I'm sorry you're feeling this way. You are not alone. Please contact your nearest emergency number or local crisis hotline immediately.";

    await db.collection("chatSessions")
      .doc(sessionId)
      .collection("messages")
      .add({
        sender: "bot",
        text: warningMessage,
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });

    await db.collection("chatSessions").doc(sessionId).update({
      status: "triaged"
    });

    return { bot: warningMessage };
  }

  // --- Call OpenAI for response ---
  const body = {
    model: "gpt-4o-mini",
    messages: [
      { role: "system", content: "You are a kind, supportive mental health companion." },
      { role: "user", content: text }
    ],
    max_tokens: 250
  };

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${OPENAI_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });

  const json = await response.json();
  const botReply = json.choices?.[0]?.message?.content || "I'm here for you.";

  // Save bot message
  await db.collection("chatSessions")
    .doc(sessionId)
    .collection("messages")
    .add({
      sender: "bot",
      text: botReply,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });

  // Update session timestamp
  await db.collection("chatSessions").doc(sessionId).update({
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });

  return { bot: botReply };
});
