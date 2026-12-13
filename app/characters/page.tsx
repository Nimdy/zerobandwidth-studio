import { redirect } from "next/navigation";

// Characters moved into the unified Canvas Studio. Keep the old URL working.
export default function CharactersPage() {
  redirect("/canvas?tab=characters");
}
