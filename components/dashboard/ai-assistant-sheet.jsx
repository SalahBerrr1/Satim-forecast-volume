"use client"

import * as React from "react"
import {
  Sparkles,
  Send,
  Bot,
  User,
  Copy,
  Check,
  Loader2,
} from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"

const SAMPLE_PROMPTS = [
  "I have a promo next Friday",
  "National holiday from Dec 25 to Dec 26",
  "Champions final match this Sunday",
]

function formatIsoDate(date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function getNextWeekday(targetDayIndex) {
  const now = new Date()
  const currentDay = now.getDay()
  let diff = (targetDayIndex - currentDay + 7) % 7
  if (diff === 0) diff = 7
  const next = new Date(now)
  next.setDate(now.getDate() + diff)
  return next
}

function buildMockEventExtraction(promptText) {
  const lower = promptText.toLowerCase()

  let category = "Commercial"
  let expectedImpact = "High"
  let estimatedLift = "+22%"
  let title = "Promotional Event"

  if (
    lower.includes("holiday") ||
    lower.includes("christmas") ||
    lower.includes("new year") ||
    lower.includes("eid") ||
    lower.includes("bank holiday")
  ) {
    category = "Holiday"
    expectedImpact = "High"
    estimatedLift = "+28%"
    title = "Public Holiday Volume Event"
  } else if (
    lower.includes("sport") ||
    lower.includes("match") ||
    lower.includes("final") ||
    lower.includes("cup") ||
    lower.includes("derby") ||
    lower.includes("marathon")
  ) {
    category = "Sports"
    expectedImpact = "Medium"
    estimatedLift = "+15%"
    title = "Major Sports Event"
  } else if (
    lower.includes("promo") ||
    lower.includes("sale") ||
    lower.includes("discount") ||
    lower.includes("campaign") ||
    lower.includes("black friday")
  ) {
    category = "Commercial"
    expectedImpact = "High"
    estimatedLift = "+24%"
    title = "Commercial Promo Campaign"
  } else {
    title =
      promptText.trim().length > 42
        ? `${promptText.trim().slice(0, 42)}...`
        : promptText.trim()
  }

  let start = getNextWeekday(5) // Default to next Friday
  let end = new Date(start)

  if (lower.includes("tomorrow")) {
    start = new Date()
    start.setDate(start.getDate() + 1)
    end = new Date(start)
  } else if (lower.includes("sunday")) {
    start = getNextWeekday(0)
    end = new Date(start)
  } else if (lower.includes("monday")) {
    start = getNextWeekday(1)
    end = new Date(start)
  } else if (lower.includes("saturday") || lower.includes("weekend")) {
    start = getNextWeekday(6)
    end = new Date(start)
    end.setDate(start.getDate() + 1)
  } else if (lower.includes("dec 25")) {
    const year = new Date().getFullYear()
    start = new Date(year, 11, 25)
    end = lower.includes("26") ? new Date(year, 11, 26) : new Date(year, 11, 25)
  } else if (lower.includes("next week")) {
    start = new Date()
    start.setDate(start.getDate() + 7)
    end = new Date(start)
    end.setDate(start.getDate() + 2)
  }

  return {
    title,
    category,
    start_date: formatIsoDate(start),
    end_date: formatIsoDate(end),
    status: "Pending Confirmation",
    expected_impact: expectedImpact,
    estimated_volume_lift: estimatedLift,
    confidence: 0.94,
    extracted_from: promptText.trim(),
  }
}

const INITIAL_MESSAGES = [
  {
    id: "welcome",
    role: "assistant",
    text: 'Describe an upcoming business event (for example, "I have a promo next Friday") and I will extract structured event details for the volume forecasting model.',
  },
]

export function AiAssistantSheet() {
  const [open, setOpen] = React.useState(false)
  const [input, setInput] = React.useState("")
  const [messages, setMessages] = React.useState(INITIAL_MESSAGES)
  const [isThinking, setIsThinking] = React.useState(false)
  const [copiedId, setCopiedId] = React.useState(null)
  const scrollEndRef = React.useRef(null)
  const timerRef = React.useRef(null)
  const nextIdRef = React.useRef(1)

  React.useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages, isThinking])

  React.useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const sendMessage = (textToSend) => {
    const trimmed = textToSend.trim()
    if (!trimmed || isThinking) return

    const userId = nextIdRef.current++
    const userMsg = {
      id: `user-${userId}`,
      role: "user",
      text: trimmed,
    }

    setMessages((prev) => [...prev, userMsg])
    setInput("")
    setIsThinking(true)

    timerRef.current = setTimeout(() => {
      const extracted = buildMockEventExtraction(trimmed)
      const aiId = nextIdRef.current++
      const assistantMsg = {
        id: `ai-${aiId}`,
        role: "assistant",
        text: "Here are the extracted event details ready for your forecast schedule:",
        json: extracted,
      }
      setMessages((prev) => [...prev, assistantMsg])
      setIsThinking(false)
    }, 450)
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    sendMessage(input)
  }

  const handleCopyJson = async (id, payload) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2))
      setCopiedId(id)
      toast.success("Copied extracted JSON to clipboard")
      setTimeout(() => setCopiedId(null), 1800)
    } catch {
      toast.error("Unable to copy JSON")
    }
  }

  return (
    <>
      {/* Floating bottom-right AI Assistant button */}
      <Button
        type="button"
        size="lg"
        onClick={() => setOpen(true)}
        aria-label="Open AI Assistant"
        className="fixed right-6 bottom-6 z-40 h-12 rounded-full px-4 shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98]"
      >
        <Sparkles className="size-4" />
        <span className="font-medium">AI Assistant</span>
      </Button>

      {/* Slide-out Sheet Panel */}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          className="flex h-full w-full flex-col gap-0 p-0 sm:max-w-md"
        >
          <SheetHeader className="border-b px-5 py-4 pr-12">
            <div className="flex items-center gap-2.5">
              <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Sparkles className="size-4" />
              </div>
              <div>
                <SheetTitle className="flex items-center gap-2 text-base">
                  AI Assistant
                  <Badge variant="secondary" className="text-[10px]">
                    Event Extractor
                  </Badge>
                </SheetTitle>
                <SheetDescription className="text-xs">
                  Convert natural language into structured forecast events.
                </SheetDescription>
              </div>
            </div>
          </SheetHeader>

          {/* Chat messages */}
          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {messages.map((msg) => {
              const isUser = msg.role === "user"
              return (
                <div
                  key={msg.id}
                  className={cn(
                    "flex items-start gap-2.5",
                    isUser && "flex-row-reverse"
                  )}
                >
                  <div
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center rounded-full border",
                      isUser
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-muted text-muted-foreground"
                    )}
                  >
                    {isUser ? (
                      <User className="size-3.5" />
                    ) : (
                      <Bot className="size-3.5" />
                    )}
                  </div>

                  <div
                    className={cn(
                      "max-w-[85%] space-y-2 rounded-xl px-3.5 py-2.5 text-sm",
                      isUser
                        ? "bg-primary text-primary-foreground"
                        : "border bg-muted/40 text-foreground"
                    )}
                  >
                    <p className="leading-relaxed">{msg.text}</p>

                    {msg.json && (
                      <div className="overflow-hidden rounded-lg border bg-background">
                        <div className="flex items-center justify-between border-b bg-muted/50 px-2.5 py-1.5">
                          <span className="font-mono text-[11px] font-medium text-muted-foreground">
                            extracted_event.json
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            className="h-6 gap-1 px-2 text-[11px]"
                            onClick={() => handleCopyJson(msg.id, msg.json)}
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check className="size-3 text-emerald-600" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="size-3" />
                                Copy
                              </>
                            )}
                          </Button>
                        </div>
                        <pre className="overflow-x-auto p-2.5 font-mono text-xs leading-relaxed text-foreground">
                          <code>{JSON.stringify(msg.json, null, 2)}</code>
                        </pre>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}

            {isThinking && (
              <div className="flex items-start gap-2.5">
                <div className="flex size-7 shrink-0 items-center justify-center rounded-full border bg-muted text-muted-foreground">
                  <Bot className="size-3.5" />
                </div>
                <div className="inline-flex items-center gap-2 rounded-xl border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" />
                  Extracting event details...
                </div>
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>

          {/* Quick sample prompts */}
          <div className="border-t bg-muted/20 px-4 py-2.5">
            <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
              Try an example:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_PROMPTS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  disabled={isThinking}
                  onClick={() => sendMessage(sample)}
                  className="rounded-full border bg-background px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>

          {/* Chat Input Composer */}
          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 border-t bg-background p-4"
          >
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="e.g., I have a promo next Friday"
              aria-label="Message AI Assistant"
              className="h-9 flex-1"
              disabled={isThinking}
            />
            <Button
              type="submit"
              size="icon-lg"
              disabled={!input.trim() || isThinking}
              aria-label="Send message"
            >
              <Send className="size-4" />
            </Button>
          </form>
        </SheetContent>
      </Sheet>
    </>
  )
}
