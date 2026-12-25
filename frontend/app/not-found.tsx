import Link from "next/link";
import { Message } from "@/components/Message";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <Message title="This page doesn't exist" body="The address may be mistyped, or the page may have been moved or deleted.">
      <Link href="/" className="site-cta">Go to modAI</Link>
    </Message>
  );
}
