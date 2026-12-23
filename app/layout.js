import "./globals.css";

export const metadata = {
  title: "Jarvis",
  description: "Ask about the page in front of you, by voice or by typing.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
