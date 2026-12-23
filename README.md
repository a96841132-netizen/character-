# Jarvis

A desktop-style voice assistant. Hold **Alt+Control**, or type, and ask about the page in front of you. Jarvis can read the built-in chess board, a worksheet, a shared screen, or a PDF, and it can draft an email for you to review before anything is sent.

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

To keep Jarvis at the top of the laptop, run:

```bash
npm run desktop
```

Jarvis sits in a notch at the top of the screen. Press **Alt+Control+J** from another window to ask about what is in front of you.

Live answers use `XAI_API_KEY`. When that variable is unset, Jarvis stays in sample mode: the chess board, worksheet, and email draft still work, and questions about other screens say that the live model is not connected. Reading the screen in front of you needs that key.

## MakeCode project

The original MakeCode Arcade character project is in [`makecode/`](makecode/).
