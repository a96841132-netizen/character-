# Jarvis

A desktop-style voice assistant. Hold **Alt+Control**, or type, and ask about the page in front of you. Jarvis can read the built-in chess board, a worksheet, a shared screen, or a PDF, and it can draft an email for you to review before anything is sent.

## Run locally

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The local server answers only this user, and only from the Jarvis page.

To keep Jarvis at the top of the laptop, run:

```bash
npm run desktop
```

Jarvis sits in a notch at the top of the screen. Press **Alt+Control+J** from another window to ask about what is in front of you. Click the notch again to close it after an answer. The desktop launcher reuses a local server only when that port is served by this user's Jarvis process. If port 3000 is already used by another program, the desktop launcher starts Jarvis on the next free local port.

Live answers use `XAI_API_KEY`. When that variable is unset, Jarvis stays in sample mode: the chess board, worksheet, and email draft still work, and questions about other screens say that the live model is not connected. Reading the screen in front of you, and desktop voice, need that key. On the desktop notch, click Speak, say the question, then click Stop.

## MakeCode project

The original MakeCode Arcade character project is in [`makecode/`](makecode/).
