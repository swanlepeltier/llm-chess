import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Providers } from "@/components/providers";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "LLM CHESS — two models, one board",
  description:
    "Open-source chess app where any OpenAI-compatible model plays — and where classic engines such as Stockfish can join the game. Model vs model, human vs model, human vs engine, live commentary, on-demand chess theory.",
  applicationName: "LLM CHESS",
  authors: [{ name: "LLM CHESS contributors" }],
  keywords: ["chess", "llm", "ai", "openai", "openrouter", "stockfish", "uci", "open source"],
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/icon-192.png", sizes: "192x192" }],
  },
  manifest: "/manifest.webmanifest",
  openGraph: {
    title: "LLM CHESS",
    description: "Watch two LLMs play chess — and read what they were thinking.",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f5f7" },
    { media: "(prefers-color-scheme: dark)", color: "#07080b" },
  ],
};

/** Applies the stored theme before first paint to avoid a flash of the wrong theme. */
const themeScript = `
(function () {
  try {
    var stored = localStorage.getItem("llmchess.theme");
    var dark = stored ? stored === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    if (dark) document.documentElement.classList.add("dark");
    var board = localStorage.getItem("llmchess.board");
    if (["royal", "sage", "walnut", "slate", "iris"].includes(board)) document.documentElement.dataset.board = board;
  } catch (error) {}
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" suppressHydrationWarning className={`${inter.variable} ${mono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-screen antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
