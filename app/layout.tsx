import type { Metadata } from "next";
import { ThemeProvider } from "next-themes";
// Fonts are bundled, so building and running never depends on Google's servers.
import "@fontsource-variable/inter";
import "@fontsource/poppins/500.css";
import "@fontsource/poppins/600.css";
import "@fontsource/poppins/700.css";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";

export const metadata: Metadata = {
  title: "Detectify",
  description:
    "Check photos and videos for face swaps, blended faces and AI-generated faces, with the evidence behind every result.",
  icons: {
    icon: [
      {
        url: "/shield.svg",
        type: "image/svg+xml",
      },
    ],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="font-sans bg-background text-foreground">
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
