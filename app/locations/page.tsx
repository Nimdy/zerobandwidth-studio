import { redirect } from "next/navigation";

// Locations moved into the unified Canvas Studio. Keep the old URL working.
export default function LocationsPage() {
  redirect("/canvas?tab=locations");
}
