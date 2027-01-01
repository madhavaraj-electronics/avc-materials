import "@fontsource-variable/inter/index.css";
import "./globals.css";
export const metadata = {
  title: "AVC • Study Materials Portal",
  description:
    "Engineering study resources for A.V.C. College students in Mayiladuthurai.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
