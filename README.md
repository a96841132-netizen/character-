# Jarvis

A desktop-style voice assistant. Hold **Alt+Control**, or type, and ask about the page in front of you. Jarvis can read the built-in chess board, a worksheet, a shared screen, or a PDF, and it can draft an email for you to review before anything is sent.

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Live answers use `XAI_API_KEY`. When that variable is unset, Jarvis stays in sample mode: the chess board, worksheet, and email draft still work, and questions about other screens say that the live model is not connected.

## MakeCode project

The original MakeCode Arcade character project is in [`makecode/`](makecode/).
