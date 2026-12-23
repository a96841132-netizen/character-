"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { CHESS_FEN, WORKSHEET, worksheetText } from "../lib/scenes.js";

const SCENES = [
  { id: "chess", label: "Chess board" },
  { id: "worksheet", label: "Worksheet" },
  { id: "mail", label: "New tab" },
  { id: "screen", label: "Share screen" },
  { id: "pdf", label: "Open PDF" },
];

const PIECES = {
  k: "♚",
  q: "♛",
  r: "♜",
  b: "♝",
  n: "♞",
  p: "♟",
  K: "♔",
  Q: "♕",
  R: "♖",
  B: "♗",
  N: "♘",
  P: "♙",
};

export default function JarvisApp() {
  const [scene, setScene] = useState("chess");
  const [live, setLive] = useState(null);
  const [question, setQuestion] = useState("");
  const [prompt, setPrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [email, setEmail] = useState(null);
  const [history, setHistory] = useState([]);
  const [screenUrl, setScreenUrl] = useState("");
  const [pdfPages, setPdfPages] = useState([]);
  const [pdfText, setPdfText] = useState("");
  const [speakOn, setSpeakOn] = useState(true);

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const recognitionRef = useRef(null);
  const listenBuffer = useRef("");
  const fileRef = useRef(null);
  const holdRef = useRef(false);

  const board = useMemo(() => new Chess(CHESS_FEN).board(), []);

  useEffect(() => {
    fetch("/api/status")
      .then((response) => response.json())
      .then((data) => setLive(Boolean(data.live)))
      .catch(() => setLive(false));
  }, []);

  useEffect(() => {
    function onKeyDown(event) {
      if (event.repeat) return;
      if (event.altKey && event.ctrlKey) {
        event.preventDefault();
        holdRef.current = true;
        startListening();
      }
    }
    function onKeyUp(event) {
      if (!holdRef.current) return;
      if (event.key === "Alt" || event.key === "Control" || !(event.altKey && event.ctrlKey)) {
        holdRef.current = false;
        stopListening(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      stopScreen();
    };
  }, []);

  async function ask(text) {
    const nextQuestion = text.trim();
    if (!nextQuestion || busy) return;
    setBusy(true);
    setError("");
    setPrompt(nextQuestion);
    setQuestion("");
    setExpanded(false);
    setEmail(null);
    try {
      const context = await captureContext();
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: nextQuestion,
          scene,
          contextText: context.contextText,
          images: context.images,
          history,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Jarvis could not answer.");
      setAnswer(data.answer || "");
      setEmail(data.email || null);
      setHistory((current) => [
        ...current,
        { role: "user", text: nextQuestion },
        { role: "assistant", text: data.answer || "" },
      ].slice(-8));
      if (speakOn && data.speak) speak(data.speak);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Jarvis could not answer.");
    } finally {
      setBusy(false);
    }
  }

  async function captureContext() {
    if (scene === "chess") {
      return { contextText: `Chess position, White to move. FEN: ${CHESS_FEN}`, images: [drawChess()] };
    }
    if (scene === "worksheet") {
      return { contextText: `${WORKSHEET.title}\n${worksheetText()}`, images: [drawWorksheet()] };
    }
    if (scene === "mail") {
      return { contextText: "A browser new-tab page is open. No message has been sent.", images: [] };
    }
    if (scene === "screen") {
      const frame = grabScreen();
      if (!frame) throw new Error("Share a screen first, then ask.");
      return { contextText: "The user shared this screen.", images: [frame] };
    }
    if (scene === "pdf") {
      if (!pdfPages.length) throw new Error("Open a PDF first, then ask.");
      return { contextText: pdfText, images: pdfPages.slice(0, 3) };
    }
    return { contextText: "", images: [] };
  }

  function drawChess() {
    const canvas = document.createElement("canvas");
    const size = 64;
    canvas.width = size * 8;
    canvas.height = size * 8;
    const ctx = canvas.getContext("2d");
    board.forEach((rank, rankIndex) => {
      rank.forEach((piece, fileIndex) => {
        const dark = (rankIndex + fileIndex) % 2 === 1;
        ctx.fillStyle = dark ? "#b58863" : "#e7d3b0";
        ctx.fillRect(fileIndex * size, rankIndex * size, size, size);
        if (!piece) return;
        ctx.fillStyle = "#1b1b1b";
        ctx.font = "42px serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const glyph = PIECES[piece.color === "w" ? piece.type.toUpperCase() : piece.type];
        ctx.fillText(glyph, fileIndex * size + size / 2, rankIndex * size + size / 2 + 2);
      });
    });
    return canvas.toDataURL("image/jpeg", 0.86);
  }

  function drawWorksheet() {
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 1100;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#f7f4ee";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#1c1c1c";
    ctx.font = "28px sans-serif";
    ctx.fillText(WORKSHEET.title, 40, 56);
    ctx.font = "16px sans-serif";
    let y = 100;
    for (const item of WORKSHEET.questions) {
      y = wrapText(ctx, `${item.id}. ${item.prompt}`, 40, y, 820, 22);
      for (const [index, choice] of item.choices.entries()) {
        y = wrapText(ctx, `${String.fromCharCode(65 + index)}. ${choice}`, 64, y, 780, 22);
      }
      y += 16;
    }
    return canvas.toDataURL("image/jpeg", 0.86);
  }

  function grabScreen() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return "";
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1280 / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.8);
    setScreenUrl(url);
    return url;
  }

  async function shareScreen() {
    stopScreen();
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    streamRef.current = stream;
    const video = videoRef.current;
    video.srcObject = stream;
    await video.play();
    stream.getVideoTracks()[0].addEventListener("ended", () => {
      stopScreen();
      setScreenUrl("");
    });
    setScene("screen");
    setScreenUrl("shared");
  }

  function stopScreen() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  async function onPdf(file) {
    if (!file) return;
    setError("");
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    const data = new Uint8Array(await file.arrayBuffer());
    const pdf = await pdfjs.getDocument({ data }).promise;
    const pages = [];
    const texts = [];
    const count = Math.min(pdf.numPages, 3);
    for (let number = 1; number <= count; number += 1) {
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: 1.3 });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
      pages.push(canvas.toDataURL("image/jpeg", 0.8));
      const content = await page.getTextContent();
      texts.push(content.items.map((item) => item.str).join(" "));
    }
    setPdfPages(pages);
    setPdfText(texts.join("\n\n"));
    setScene("pdf");
  }

  function startListening() {
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Speech) {
      setError("This browser cannot hear speech. Type the question instead.");
      return;
    }
    if (recognitionRef.current) return;
    const recognition = new Speech();
    recognition.lang = "en-US";
    recognition.interimResults = true;
    recognition.continuous = true;
    listenBuffer.current = "";
    recognition.onresult = (event) => {
      let said = "";
      for (let i = 0; i < event.results.length; i += 1) said += event.results[i][0].transcript;
      listenBuffer.current = said.trim();
      setQuestion(listenBuffer.current);
    };
    recognition.onerror = (event) => {
      setListening(false);
      recognitionRef.current = null;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setError("Microphone access is blocked. Allow the microphone, or type the question.");
      } else if (event.error !== "aborted" && event.error !== "no-speech") {
        setError("Jarvis could not hear that. Type the question, or try Speak again.");
      }
    };
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    recognitionRef.current = recognition;
    setListening(true);
    setError("");
    recognition.start();
  }

  function stopListening(submit) {
    const recognition = recognitionRef.current;
    if (recognition) recognition.stop();
    recognitionRef.current = null;
    setListening(false);
    const said = listenBuffer.current.trim();
    if (submit && said) ask(said);
    else if (submit && listening) setError("I did not catch a question. Hold Speak and try again, or type it.");
  }

  function speak(text) {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
  }

  function openMail() {
    if (!email) return;
    const to = email.to.trim();
    if (to && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      setError("That email address does not look valid.");
      return;
    }
    const href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`;
    window.location.href = href;
  }

  return (
    <div className="app">
      <aside className="rail">
        <div className="brand">
          <div className="mark">J</div>
          <div>
            <strong>Jarvis</strong>
            <span>{live ? "Live model" : live === false ? "Sample mode" : "Starting"}</span>
          </div>
        </div>
        {SCENES.map((item) => (
          <button
            key={item.id}
            className={scene === item.id ? "active" : ""}
            onClick={() => {
              if (item.id === "pdf") fileRef.current?.click();
              else if (item.id === "screen") shareScreen().catch(() => setError("Screen share was cancelled."));
              else setScene(item.id);
            }}
          >
            {item.label}
          </button>
        ))}
        <button onClick={() => setSpeakOn((value) => !value)}>{speakOn ? "Voice replies on" : "Voice replies off"}</button>
        <p className="hint">Hold Alt and Control to speak. Release to ask.</p>
        <input
          ref={fileRef}
          className="file"
          type="file"
          accept="application/pdf"
          onChange={(event) => onPdf(event.target.files?.[0]).catch(() => setError("That PDF could not be opened."))}
        />
      </aside>

      <main className="stage-wrap">
        <div className="jarvis">
        <div className="panel">
          <div className="panel-top">
            <div className="who"><span className="star">✦</span> Jarvis</div>
            <span className="mode">{listening ? "Listening" : busy ? "Thinking" : error ? "Needs attention" : "Ready"}</span>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              ask(question);
            }}
          >
            <input
              type="text"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder={listening ? "Listening…" : "Ask about this page"}
              aria-label="Ask Jarvis"
            />
            <button
              type="button"
              className={listening ? "mic hot" : "mic"}
              onClick={() => (listening ? stopListening(true) : startListening())}
            >
              {listening ? "Stop" : "Speak"}
            </button>
            <button className="primary" type="submit" disabled={busy}>Ask</button>
          </form>
          {prompt ? <div className="hintbar">{prompt}</div> : null}
          {answer ? <div className={expanded ? "answer" : "answer clamp"}>{answer}</div> : null}
          {answer && answer.length > 220 ? (
            <div className="row">
              <button className="ghost" type="button" onClick={() => setExpanded((value) => !value)}>
                {expanded ? "Show less" : "Open answer"}
              </button>
            </div>
          ) : null}
          {email ? (
            <div className="mail">
              <label>To<input value={email.to} onChange={(event) => setEmail({ ...email, to: event.target.value })} /></label>
              <label>Subject<input value={email.subject} onChange={(event) => setEmail({ ...email, subject: event.target.value })} /></label>
              <label>Message<textarea value={email.body} onChange={(event) => setEmail({ ...email, body: event.target.value })} /></label>
              <button className="primary" type="button" onClick={openMail}>Review in mail</button>
            </div>
          ) : null}
          {error ? <div className="hintbar error">{error}</div> : null}
          <div className="hintbar">Type, or hold Alt and Control to speak. Emails stay drafts until you send them.</div>
        </div>
        </div>

        {live === false ? (
          <p className="banner">Sample mode is on in this preview. The chess board, worksheet, and email draft work here. Live reading of a shared screen or a new PDF starts after the app is published with the xAI key.</p>
        ) : null}

        <section className="stage">
          <div className="scene-bar">
            <h1>{SCENES.find((item) => item.id === scene)?.label}</h1>
            <span className="meta">{scene === "chess" ? "White to move" : "Ask Jarvis about this page"}</span>
          </div>
          <div className="scene-body">
            {scene === "chess" ? <ChessBoard board={board} /> : null}
            {scene === "worksheet" ? <Worksheet /> : null}
            {scene === "mail" ? <NewTab /> : null}
            <video ref={videoRef} className="capture" hidden={scene !== "screen"} muted playsInline />
            {scene === "screen" && !screenUrl ? <p className="empty">Share a window or tab, then ask what is on it.</p> : null}
            {scene === "screen" && screenUrl ? <p className="meta">Screen is shared. Ask what is on it.</p> : null}
            {scene === "pdf" ? (
              pdfPages.length ? pdfPages.map((page) => <img key={page.slice(0, 48)} className="pdf-page" src={page} alt="PDF page" />) : <p className="empty">Open a PDF to let Jarvis read it.</p>
            ) : null}
          </div>
        </section>
      </main>
    </div>
  );
}

function ChessBoard({ board }) {
  return (
    <div className="board-wrap">
      <div className="board" aria-label="Chess board, White to move">
        {board.map((rank, rankIndex) =>
          rank.map((piece, fileIndex) => {
            const dark = (rankIndex + fileIndex) % 2 === 1;
            const square = `${"abcdefgh"[fileIndex]}${8 - rankIndex}`;
            const glyph = piece ? PIECES[piece.color === "w" ? piece.type.toUpperCase() : piece.type] : "";
            return (
              <div key={square} className={dark ? "sq dark" : "sq light"}>
                {glyph}
                {fileIndex === 0 || rankIndex === 7 ? <span className="coord">{square}</span> : null}
              </div>
            );
          }),
        )}
      </div>
      <p className="meta">White to move. Ask how White can checkmate in one move.</p>
    </div>
  );
}

function Worksheet() {
  return (
    <article className="sheet">
      <h2>{WORKSHEET.title}</h2>
      <p>{WORKSHEET.subtitle}</p>
      <ol>
        {WORKSHEET.questions.map((question) => (
          <li key={question.id}>
            <div>{question.prompt}</div>
            <div className="choices">
              {question.choices.map((choice, index) => (
                <div key={choice}>{String.fromCharCode(65 + index)}. {choice}</div>
              ))}
            </div>
          </li>
        ))}
      </ol>
    </article>
  );
}

function NewTab() {
  return (
    <div className="browser">
      <div className="browser-chrome">
        <span className="dot" />
        <span className="dot" />
        <span className="dot" />
        <div className="url">New tab</div>
      </div>
      <div className="desktop">
        <div className="tiles">
          {["Mail", "Docs", "Files", "Calendar"].map((name) => (
            <div className="tile" key={name}><i>{name.slice(0, 1)}</i>{name}</div>
          ))}
        </div>
      </div>
    </div>
  );
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(" ");
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth) {
      ctx.fillText(line, x, y);
      y += lineHeight;
      line = word;
    } else {
      line = next;
    }
  }
  if (line) {
    ctx.fillText(line, x, y);
    y += lineHeight;
  }
  return y;
}
