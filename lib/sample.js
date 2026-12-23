import { Chess } from "chess.js";
import { CHESS_FEN, WORKSHEET } from "./scenes.js";

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

export function sampleReply({ question, scene, contextText }) {
  const text = question.trim();
  const lower = text.toLowerCase();

  if (wantsEmail(lower)) {
    return draftEmail(text);
  }

  if (scene === "chess" && asksAboutBoard(lower)) {
    return answerChess();
  }

  if (scene === "worksheet" && asksForAnswers(lower)) {
    return answerWorksheet();
  }

  if (scene === "pdf" && contextText && asksForAnswers(lower)) {
    return {
      answer:
        "I can read the text from this PDF, but sample mode cannot solve a new document on its own. Here is the start of what I extracted:\n\n" +
        contextText.slice(0, 700),
      speak: "I extracted the PDF text. Sample mode cannot solve a new document yet.",
      email: null,
      mode: "sample",
    };
  }

  if (scene === "chess") {
    return {
      answer:
        "This board is White to move. Ask how White can checkmate, and I will look for the mate in one.",
      speak: "White is to move. Ask me for the checkmate.",
      email: null,
      mode: "sample",
    };
  }

  if (scene === "worksheet") {
    return answerWorksheet();
  }

  return {
    answer:
      "Sample mode can answer the chess board, the worksheet, and email drafts. Share a screen or upload a PDF after the live model is connected, and I will read that page.",
    speak: "Sample mode is on. Try the chess board, the worksheet, or an email draft.",
    email: null,
    mode: "sample",
  };
}

function asksAboutBoard(lower) {
  return /mate|checkmate|move|chess|board|play|best/.test(lower);
}

function asksForAnswers(lower) {
  return /answer|homework|question|solve|worksheet|quiz|pdf|do my/.test(lower) || lower.length < 80;
}

function wantsEmail(lower) {
  return /\b(e-?mail|mail)\b/.test(lower) && /\b(send|draft|write|tell)\b/.test(lower);
}

function answerChess() {
  const chess = new Chess(CHESS_FEN);
  for (const move of chess.moves({ verbose: true })) {
    chess.move(move.san);
    const mate = chess.isCheckmate();
    chess.undo();
    if (mate) {
      const piece = move.piece === "q" ? "queen" : move.piece;
      const answer = `Move the ${piece} from ${move.from} to ${move.to}. That is checkmate: the black king has no legal square, and no piece can capture the queen or block the check.`;
      return {
        answer,
        speak: `Move the ${piece} from ${move.from} to ${move.to} for checkmate.`,
        email: null,
        mode: "sample",
      };
    }
  }
  return {
    answer: "I could not find a mate in one on this board.",
    speak: "I could not find a mate in one.",
    email: null,
    mode: "sample",
  };
}

function answerWorksheet() {
  const lines = WORKSHEET.questions.map(
    (question) => `${question.id}. ${question.answer}) ${question.choices[question.answer.charCodeAt(0) - 65]}\n${question.why}`,
  );
  const letters = WORKSHEET.questions.map((question) => question.answer).join(", ");
  return {
    answer: `The answers are ${letters}.\n\n${lines.join("\n\n")}`,
    speak: `The answers are ${letters}.`,
    email: null,
    mode: "sample",
  };
}

function draftEmail(question) {
  const address = question.match(EMAIL_RE)?.[0] || "";
  const sick = /sick|ill|unwell|not feeling/.test(question.toLowerCase());
  const boss = /\bboss\b/i.test(question);
  const subject = sick ? "Out sick today" : "Following up";
  const body = sick
    ? "Hi,\n\nI'm not feeling well today and won't be able to make it in. I'll keep you updated and let you know when I'm feeling better.\n\nThanks"
    : `Hi,\n\n${question.replace(/^jarvis,?\s*/i, "")}\n\nThanks`;
  const who = address || (boss ? "your boss" : "the recipient");
  return {
    answer: address
      ? `I drafted the email to ${address}. Please review it before sending.`
      : `I drafted the email to ${who}. Add the address, then review it before sending.`,
    speak: "I drafted the email. Please review it.",
    email: {
      to: address,
      subject,
      body,
    },
    mode: "sample",
  };
}
