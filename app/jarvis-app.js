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
  const [desktop, setDesktop] = useState(false);
  const [notchOpen, setNotchOpen] = useState(false);

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const recognitionRef = useRef(null);
  const listenBuffer = useRef("");
  const fileRef = useRef(null);
  const holdRef = useRef(false);
  const micSessionRef = useRef(false);
  const askingRef = useRef(false);
  const submitSpeechRef = useRef(false);
  const startListeningRef = useRef(() => {});
  const stopListeningRef = useRef(() => {});
  const askRef = useRef(async () => {});
  const speechFailedRef = useRef(false);
  const speechStartedRef = useRef(false);
  const committedSpeechRef = useRef("");
  const questionRef = useRef("");
  const speechClosedRef = useRef(false);
  const recorderRef = useRef(null);
  const recordStreamRef = useRef(null);
  const recordChunksRef = useRef([]);
  const recordGenRef = useRef(0);
  const recordPendingRef = useRef(false);
  const transcribingRef = useRef(false);
  const desktopVoiceRef = useRef(false);

  const board = useMemo(() => new Chess(CHESS_FEN).board(), []);

  useEffect(() => {
    fetch("/api/status")
      .then((response) => response.json())
      .then((data) => setLive(Boolean(data.live)))
      .catch(() => setLive(false));
  }, []);

  useEffect(() => {
    const bridge = window.jarvisDesktop;
    if (!bridge && !window.location.search.includes("notch=1")) return undefined;
    setDesktop(true);
    desktopVoiceRef.current = Boolean(bridge);
    if (!bridge) return undefined;
    setScene("screen");
    const stop = bridge.onListen(() => {
      setScene("screen");
      setNotchOpen(true);
      startListeningRef.current();
    });
    bridge.ready?.();
    return stop;
  }, []);

  useEffect(() => {
    if (!desktop) return;
    if (listening || busy || answer || error || email) setNotchOpen(true);
  }, [desktop, listening, busy, answer, error, email]);

  useEffect(() => {
    if (!desktop || !window.jarvisDesktop?.setOpen) return undefined;
    const open = notchOpen || listening || busy;
    const report = () => {
      const height = document.querySelector(".notch")?.getBoundingClientRect().height || 0;
      window.jarvisDesktop.setOpen(open, height);
    };
    report();
    const observer = new ResizeObserver(report);
    const node = document.querySelector(".notch");
    if (node) observer.observe(node);
    return () => observer.disconnect();
  }, [desktop, notchOpen, listening, busy, answer, error, email]);

  useEffect(() => {
    function releaseHold() {
      if (!holdRef.current) return;
      holdRef.current = false;
      stopListeningRef.current(true);
    }
    function onKeyDown(event) {
      if (holdRef.current && !(event.altKey && event.ctrlKey)) releaseHold();
      if (event.repeat) return;
      if (event.key === "AltGraph") return;
      const shortcutKey = event.key === "Alt" || event.key === "Control";
      if (shortcutKey && event.altKey && event.ctrlKey) {
        event.preventDefault();
        holdRef.current = true;
        startListeningRef.current();
      }
    }
    function onKeyUp(event) {
      if (!holdRef.current) return;
      if (event.key === "Alt" || event.key === "Control" || event.key === "AltGraph" || !(event.altKey && event.ctrlKey)) {
        releaseHold();
      }
    }
    function onPointerDown(event) {
      if (holdRef.current && !(event.altKey && event.ctrlKey)) releaseHold();
    }
    function onVisibility() {
      if (document.visibilityState === "hidden") releaseHold();
    }
    function onWindowBlur() {
      if (!holdRef.current) return;
      const permissions = navigator.permissions;
      if (!permissions?.query) {
        if (speechStartedRef.current) releaseHold();
        return;
      }
      permissions.query({ name: "microphone" }).then((status) => {
        if (!holdRef.current) return;
        if (status.state === "granted" || (status.state !== "prompt" && speechStartedRef.current)) releaseHold();
      }).catch(() => {
        if (holdRef.current && speechStartedRef.current) releaseHold();
      });
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("blur", onWindowBlur);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("blur", onWindowBlur);
      document.removeEventListener("visibilitychange", onVisibility);
      stopScreen();
    };
  }, []);

  function rememberQuestion(value) {
    questionRef.current = value;
    setQuestion(value);
  }

  function stopRecorder() {
    recordGenRef.current += 1;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    const stream = recordStreamRef.current;
    recordStreamRef.current = null;
    recordChunksRef.current = [];
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        recorderRef.current = null;
      }
    }
    stream?.getTracks().forEach((track) => track.stop());
  }

  function closeSpeechSession() {
    speechClosedRef.current = true;
    holdRef.current = false;
    micSessionRef.current = false;
    submitSpeechRef.current = false;
    listenBuffer.current = "";
    committedSpeechRef.current = "";
    recordPendingRef.current = false;
    stopRecorder();
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) {
      try {
        recognition.stop();
      } catch {
        recognitionRef.current = null;
      }
    }
    setListening(false);
  }

  async function ask(text) {
    const nextQuestion = text.trim();
    if (!nextQuestion || askingRef.current) return;
    closeSpeechSession();
    askingRef.current = true;
    setBusy(true);
    setError("");
    setPrompt(nextQuestion);
    rememberQuestion("");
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
      askingRef.current = false;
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
      const frame = window.jarvisDesktop ? await window.jarvisDesktop.captureScreen() : grabScreen();
      if (!frame) throw new Error(window.jarvisDesktop ? "Jarvis could not capture the screen." : "Share a screen first, then ask.");
      if (window.jarvisDesktop) setScreenUrl(frame);
      return { contextText: "The user is looking at this screen.", images: [frame] };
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
    return canvasToJpeg(canvas);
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
    return canvasToJpeg(canvas);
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
    const url = canvasToJpeg(canvas);
    setScreenUrl(url);
    return url;
  }

  async function shareScreen() {
    if (window.jarvisDesktop) {
      const frame = await window.jarvisDesktop.captureScreen();
      if (!frame) throw new Error("Jarvis could not capture the screen.");
      setScene("screen");
      setScreenUrl(frame);
      return;
    }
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
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(1.3, 1400 / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
      pages.push(canvasToJpeg(canvas));
      const content = await page.getTextContent();
      texts.push(content.items.map((item) => item.str).join(" "));
    }
    setPdfPages(pages);
    setPdfText(texts.join("\n\n"));
    setScene("pdf");
  }

  async function startDesktopListening() {
    if (recorderRef.current || recordStreamRef.current || recordPendingRef.current) return;
    if (askingRef.current || transcribingRef.current) return;
    const gen = recordGenRef.current + 1;
    recordGenRef.current = gen;
    recordPendingRef.current = true;
    setNotchOpen(true);
    setListening(true);
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (recordGenRef.current !== gen) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      const chunks = [];
      recordChunksRef.current = chunks;
      recorder.ondataavailable = (event) => {
        if (event.data?.size) chunks.push(event.data);
      };
      recordStreamRef.current = stream;
      recorderRef.current = recorder;
      recorder.start();
    } catch {
      if (recordGenRef.current !== gen) return;
      recordStreamRef.current = null;
      recorderRef.current = null;
      setListening(false);
      setError("Microphone access is blocked. Allow the microphone, or type the question.");
    } finally {
      if (recordGenRef.current === gen) recordPendingRef.current = false;
    }
  }

  async function stopDesktopListening(submit) {
    holdRef.current = false;
    const recorder = recorderRef.current;
    const stream = recordStreamRef.current;
    const chunks = recordChunksRef.current;
    recorderRef.current = null;
    recordStreamRef.current = null;
    setListening(false);
    if (!recorder) {
      if (!recordPendingRef.current) return;
      recordGenRef.current += 1;
      recordPendingRef.current = false;
      stream?.getTracks().forEach((track) => track.stop());
      setListening(false);
      return;
    }
    const gen = recordGenRef.current;
    const blob = await new Promise((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
      try {
        if (recorder.state !== "inactive") recorder.stop();
        else resolve(new Blob(chunks, { type: recorder.mimeType || "audio/webm" }));
      } catch {
        resolve(new Blob([]));
      }
    });
    stream?.getTracks().forEach((track) => track.stop());
    if (recordChunksRef.current === chunks) recordChunksRef.current = [];
    if (!submit || recordGenRef.current !== gen) return;
    if (!blob.size) {
      setError("I did not catch a question. Click Speak and try again, or type it.");
      return;
    }
    transcribingRef.current = true;
    setBusy(true);
    try {
      const response = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": blob.type || "audio/webm" },
        body: blob,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Jarvis could not hear that. Type the question.");
      const text = String(data.text || "").trim();
      if (!text) setError("I did not catch a question. Click Speak and try again, or type it.");
      else {
        rememberQuestion(text);
        await askRef.current(text);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Jarvis could not hear that. Type the question.");
    } finally {
      transcribingRef.current = false;
      if (!askingRef.current) setBusy(false);
    }
  }

  function startListening(keepTranscript) {
    if (desktopVoiceRef.current) {
      startDesktopListening();
      return;
    }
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
    if (!keepTranscript) {
      listenBuffer.current = "";
      committedSpeechRef.current = "";
      speechFailedRef.current = false;
      speechStartedRef.current = false;
      speechClosedRef.current = false;
      micSessionRef.current = true;
    }
    submitSpeechRef.current = false;
    recognition.onstart = () => {
      if (recognitionRef.current !== recognition) return;
      speechStartedRef.current = true;
    };
    recognition.onresult = (event) => {
      if (recognitionRef.current !== recognition) return;
      let said = "";
      for (let i = 0; i < event.results.length; i += 1) said += event.results[i][0].transcript;
      listenBuffer.current = [committedSpeechRef.current, said.trim()].filter(Boolean).join(" ");
      rememberQuestion(listenBuffer.current);
    };
    recognition.onerror = (event) => {
      if (recognitionRef.current !== recognition) return;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        speechFailedRef.current = true;
        setError("Microphone access is blocked. Allow the microphone, or type the question.");
      } else if (event.error !== "aborted" && event.error !== "no-speech") {
        speechFailedRef.current = true;
        if (!listenBuffer.current.trim()) setError("Jarvis could not hear that. Type the question, or try Speak again.");
      }
    };
    recognition.onend = () => {
      if (recognitionRef.current !== recognition) return;
      recognitionRef.current = null;
      const shouldSubmit = submitSpeechRef.current;
      submitSpeechRef.current = false;
      if (!shouldSubmit && micSessionRef.current && !speechFailedRef.current) {
        committedSpeechRef.current = listenBuffer.current;
        startListeningRef.current(true);
        return;
      }
      micSessionRef.current = false;
      setListening(false);
      if (shouldSubmit) finishSpeech();
      else if (!holdRef.current && speechFailedRef.current && unsentSpeechWaiting()) {
        setError("Listening stopped. The words heard so far are in the question box. Click Ask to send them.");
      }
    };
    recognitionRef.current = recognition;
    setListening(true);
    if (!keepTranscript) setError("");
    try {
      recognition.start();
    } catch {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      micSessionRef.current = false;
      setListening(false);
      if (!listenBuffer.current.trim()) {
        speechFailedRef.current = true;
        setError("Jarvis could not start listening. Type the question, or try Speak again.");
      } else if (!holdRef.current && unsentSpeechWaiting()) {
        setError("Listening stopped. The words heard so far are in the question box. Click Ask to send them.");
      }
    }
  }

  function unsentSpeechWaiting() {
    const said = listenBuffer.current.trim();
    return Boolean(said && questionRef.current.trim() === said);
  }

  function finishSpeech() {
    if (speechClosedRef.current) return;
    const said = listenBuffer.current.trim();
    listenBuffer.current = "";
    committedSpeechRef.current = "";
    setListening(false);
    if (said) askRef.current(said);
    else if (!speechFailedRef.current) setError("I did not catch a question. Hold Speak and try again, or type it.");
  }

  function stopListening(submit) {
    if (desktopVoiceRef.current) {
      stopDesktopListening(Boolean(submit));
      return;
    }
    holdRef.current = false;
    micSessionRef.current = false;
    const recognition = recognitionRef.current;
    if (!recognition) {
      if (submit) finishSpeech();
      else setListening(false);
      return;
    }
    submitSpeechRef.current = Boolean(submit);
    try {
      recognition.stop();
    } catch {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      if (submit) finishSpeech();
      else setListening(false);
    }
  }

  startListeningRef.current = (keepTranscript) => startListening(keepTranscript === true);
  stopListeningRef.current = stopListening;
  askRef.current = ask;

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
    if (href.length > 1800) {
      const draft = [`To: ${to}`, `Subject: ${email.subject}`, "", email.body].join("\n");
      const copied = window.jarvisDesktop?.copyText
        ? window.jarvisDesktop.copyText(draft)
        : navigator.clipboard.writeText(draft);
      Promise.resolve(copied).then(
        (ok) => setError(ok === false
          ? "This draft is too long to copy. Copy it from the form and paste it into your mail app."
          : "This draft is too long for a mail link, so it was copied. Paste it into your mail app."),
        () => setError("This draft is too long for a mail link. Copy it from the form and paste it into your mail app."),
      );
      return;
    }
    window.location.href = href;
  }

  if (desktop) {
    const open = notchOpen || listening || busy;
    const mood = listening ? " listening" : busy ? " busy" : error ? " alert" : "";
    return (
      <div className={`notch${open ? " open" : ""}${mood}`}>
        <button
          className="notch-pill"
          type="button"
          onClick={() => {
            if (listening || busy) return;
            setNotchOpen((value) => !value);
          }}
        >
          <span className="notch-ticks" aria-hidden="true" />
          <span className="notch-brand"><i /> JARVIS</span>
          <span className="notch-core" aria-hidden="true"><b /></span>
          <span className="notch-state">{listening ? "LISTENING" : busy ? "THINKING" : error ? "CHECK" : "READY"}</span>
          <span className="notch-ticks right" aria-hidden="true" />
        </button>
        {open ? (
          <div className="notch-body">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                ask(question);
              }}
            >
              <input
                type="text"
                value={question}
                onChange={(event) => rememberQuestion(event.target.value)}
                placeholder={listening ? "Listening…" : "Ask about this screen"}
                aria-label="Ask Jarvis"
              />
              <button
                type="button"
                className={listening ? "mic hot" : "mic"}
                disabled={busy && !listening}
                onClick={() => (listening ? stopListening(true) : startListening())}
              >
                {listening ? "Stop" : "Speak"}
              </button>
              <button className="primary" type="submit" disabled={busy}>Ask</button>
            </form>
            {answer ? <div className="answer">{answer}</div> : null}
            {email ? (
              <div className="mail">
                <label>To<input value={email.to} onChange={(event) => setEmail({ ...email, to: event.target.value })} /></label>
                <label>Subject<input value={email.subject} onChange={(event) => setEmail({ ...email, subject: event.target.value })} /></label>
                <label>Message<textarea value={email.body} onChange={(event) => setEmail({ ...email, body: event.target.value })} /></label>
                <button className="primary" type="button" onClick={openMail}>Review in mail</button>
              </div>
            ) : null}
            {error ? <div className="hintbar error">{error}</div> : null}
            <div className="hintbar">Alt+Control+J asks about the screen in front of you. Emails stay drafts until you send them.</div>
          </div>
        ) : null}
      </div>
    );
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
              else if (item.id === "screen") shareScreen().catch(() => setError(window.jarvisDesktop ? "Jarvis could not capture the screen." : "Screen share was cancelled."));
              else setScene(item.id);
            }}
          >
            {item.id === "screen" && desktop ? "Current screen" : item.label}
          </button>
        ))}
        <button onClick={() => setSpeakOn((value) => !value)}>{speakOn ? "Voice replies on" : "Voice replies off"}</button>
        <p className="hint">{desktop ? "Press Alt+Control+J from any window to ask about the screen." : "Hold Alt and Control to speak. Release to ask."}</p>
        <input
          ref={fileRef}
          className="file"
          type="file"
          accept="application/pdf"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            onPdf(file).catch(() => setError("That PDF could not be opened."));
          }}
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
              onChange={(event) => rememberQuestion(event.target.value)}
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
          <div className="hintbar">{desktop ? "Press Alt+Control+J from any window, or type. Emails stay drafts until you send them." : "Type, or hold Alt and Control to speak. Emails stay drafts until you send them."}</div>
        </div>
        </div>

        {live === false ? (
          <p className="banner">{desktop ? "Sample mode is on. The chess board, worksheet, and email draft work here. Reading the screen in front of you needs the xAI key." : "Sample mode is on in this preview. The chess board, worksheet, and email draft work here. Live reading of a shared screen or a new PDF starts after the app is published with the xAI key."}</p>
        ) : null}

        <section className="stage">
          <div className="scene-bar">
            <h1>{scene === "screen" && desktop ? "Current screen" : SCENES.find((item) => item.id === scene)?.label}</h1>
            <span className="meta">{scene === "chess" ? "White to move" : "Ask Jarvis about this page"}</span>
          </div>
          <div className="scene-body">
            {scene === "chess" ? <ChessBoard board={board} /> : null}
            {scene === "worksheet" ? <Worksheet /> : null}
            {scene === "mail" ? <NewTab /> : null}
            <video ref={videoRef} className="capture" hidden={desktop || scene !== "screen"} muted playsInline />
            {scene === "screen" && !screenUrl ? <p className="empty">{desktop ? "Ask about the screen in front of you. Alt+Control+J works after you switch tabs." : "Share a window or tab, then ask what is on it."}</p> : null}
            {scene === "screen" && screenUrl ? <img className="pdf-page" src={screenUrl} alt="Current screen" /> : null}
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

function canvasToJpeg(canvas) {
  let source = canvas;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    let quality = 0.82;
    let url = source.toDataURL("image/jpeg", quality);
    while (url.length > 1_200_000 && quality > 0.4) {
      quality -= 0.12;
      url = source.toDataURL("image/jpeg", quality);
    }
    if (url.length <= 1_200_000) return url;
    const next = document.createElement("canvas");
    next.width = Math.max(16, Math.round(source.width * 0.7));
    next.height = Math.max(16, Math.round(source.height * 0.7));
    next.getContext("2d").drawImage(source, 0, 0, next.width, next.height);
    source = next;
  }
  return source.toDataURL("image/jpeg", 0.4);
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
