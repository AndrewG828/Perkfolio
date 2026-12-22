import Link from "next/link";
import { cn } from "@/shared/lib/format";

/** Whose data the airport maps are made of: wherever a map shows. The About page has the whole list, with licenses. */
export function MapCredit({ className }: { className?: string }) {
  return (
    <p className={cn("text-ink-2", className)}>
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">
        © OpenStreetMap contributors
      </a>
      ,{" "}
      <Link href="/about#maps" className="underline-offset-2 hover:underline">
        Overture Maps Foundation
      </Link>
    </p>
  );
}
