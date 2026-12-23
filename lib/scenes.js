export const CHESS_FEN = "6k1/5ppp/8/8/8/8/5PPP/4Q1K1 w - - 0 1";

export const WORKSHEET = {
  title: "Forces practice",
  subtitle: "Five questions. Choose the best answer.",
  questions: [
    {
      id: 1,
      prompt: "A 4.0 kg crate is pushed across a floor with a net force of 10 N. What is its acceleration?",
      choices: ["0.40 m/s²", "2.5 m/s²", "14 m/s²", "40 m/s²"],
      answer: "B",
      why: "a = F / m = 10 / 4.0 = 2.5 m/s².",
    },
    {
      id: 2,
      prompt: "A book rests on a table. The table pushes up on the book with 12 N. What is the book’s weight?",
      choices: ["0 N", "6 N", "12 N", "24 N"],
      answer: "C",
      why: "At rest, the upward force balances the weight, so the weight is 12 N.",
    },
    {
      id: 3,
      prompt: "Two forces act on a cart: 18 N to the right and 6 N to the left. What is the net force?",
      choices: ["6 N left", "12 N right", "18 N right", "24 N right"],
      answer: "B",
      why: "The forces oppose, so the net force is 18 − 6 = 12 N to the right.",
    },
    {
      id: 4,
      prompt: "A 2.0 kg object speeds up from rest to 6.0 m/s in 3.0 s. What net force acts on it?",
      choices: ["2.0 N", "4.0 N", "6.0 N", "9.0 N"],
      answer: "B",
      why: "a = 6.0 / 3.0 = 2.0 m/s², and F = ma = 2.0 × 2.0 = 4.0 N.",
    },
    {
      id: 5,
      prompt: "A spring scale reads 30 N when a backpack hangs at rest. What is the backpack’s mass? Use g = 10 m/s².",
      choices: ["0.30 kg", "3.0 kg", "30 kg", "300 kg"],
      answer: "B",
      why: "m = W / g = 30 / 10 = 3.0 kg.",
    },
  ],
};

export function worksheetText() {
  return WORKSHEET.questions
    .map((question) => {
      const choices = question.choices
        .map((choice, index) => `${String.fromCharCode(65 + index)}. ${choice}`)
        .join(" ");
      return `${question.id}. ${question.prompt} ${choices}`;
    })
    .join("\n");
}
