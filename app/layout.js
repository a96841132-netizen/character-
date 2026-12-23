import "./globals.css";

export const metadata = {
  title: "Jarvis",
  description: "Ask about the page in front of you, by voice or by typing.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <script dangerouslySetInnerHTML={{ __html: 'if(location.search.includes("notch=1"))document.documentElement.dataset.notch="1"' }} />
        {children}
      </body>
    </html>
  );
}
