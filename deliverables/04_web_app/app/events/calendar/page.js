import { EventsView } from "@/components/pages/events-view"

export const metadata = {
  title: "Events Calendar",
}

export default function EventsCalendarPage() {
  return <EventsView initialView="calendar" />
}
