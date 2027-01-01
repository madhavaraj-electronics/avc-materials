"use client";
import Link from "next/link";
export default function ErrorPage() {
  return (
    <main className="wrap py-20">
      <h2>Portal temporarily unavailable</h2>
      <p>Check your connection or contact the administrator.</p>
      <Link prefetch={false} href="/">
        Try again
      </Link>
    </main>
  );
}
