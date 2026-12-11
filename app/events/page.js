import { EventsView } from "@/components/pages/events-view"

export const metadata = {
  title: "Events",
}

export default function EventsPage() {
  return <EventsView initialView="list" />
}
