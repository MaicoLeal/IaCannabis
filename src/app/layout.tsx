import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "IAcannabis — Trazabilidad de Vivero",
  description:
    "IAcannabis: sistema MVP de trazabilidad de genética, plantas madre, lotes de plantines, calidad y entregas (Paraguay).",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#146c43",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es-PY">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
