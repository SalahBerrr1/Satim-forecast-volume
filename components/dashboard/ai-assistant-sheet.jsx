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
  CalendarPlus,
} from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import {
  DeclareEventDialog,
  mapAiResponseToFormValues,
} from "@/components/events/declare-event-dialog"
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
  "Scheduled core banking maintenance this Sunday",
]

const INITIAL_MESSAGES = [
  {
    id: "welcome",
    role: "assistant",
    text: 'Describe an upcoming business event (for example, "I have a promo next Friday") and I will extract the event details and pre-fill the Declare Event form for your review.',
  },
]

export function AiAssistantSheet() {
  const [open, setOpen] = React.useState(false)
  const [input, setInput] = React.useState("")
  const [messages, setMessages] = React.useState(INITIAL_MESSAGES)
  const [isThinking, setIsThinking] = React.useState(false)
  const [copiedId, setCopiedId] = React.useState(null)
  const [declareModalOpen, setDeclareModalOpen] = React.useState(false)
  const [draftEventValues, setDraftEventValues] = React.useState(null)

  const scrollEndRef = React.useRef(null)
  const nextIdRef = React.useRef(1)

  React.useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages, isThinking])

  const openDeclareModalWithData = React.useCallback((aiPayload) => {
    const mapped = mapAiResponseToFormValues(aiPayload)
    setDraftEventValues(mapped)
    setOpen(false)
    setDeclareModalOpen(true)
  }, [])

  const sendMessage = async (textToSend) => {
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

    try {
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: trimmed }),
      })

      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(
          payload?.error || `Failed to extract event (${res.status})`
        )
      }

      const aiId = nextIdRef.current++
      const assistantMsg = {
        id: `ai-${aiId}`,
        role: "assistant",
        text: "I extracted the event details below and opened the Declare Event form for your review:",
        json: payload,
      }
      setMessages((prev) => [...prev, assistantMsg])
      openDeclareModalWithData(payload)
    } catch (err) {
      const errorMessage =
        err?.message || "Could not process your request with the AI service."
      const aiId = nextIdRef.current++
      setMessages((prev) => [
        ...prev,
        {
          id: `ai-${aiId}`,
          role: "assistant",
          text: `Sorry, I couldn't extract the event: ${errorMessage}`,
          isError: true,
        },
      ])
      toast.error("AI extraction failed", { description: errorMessage })
    } finally {
      setIsThinking(false)
    }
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
                        : msg.isError
                          ? "border border-destructive/40 bg-destructive/10 text-destructive"
                          : "border bg-muted/40 text-foreground"
                    )}
                  >
                    <p className="leading-relaxed">{msg.text}</p>

                    {msg.json && (
                      <div className="space-y-2">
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

                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className="w-full gap-1.5"
                          onClick={() => openDeclareModalWithData(msg.json)}
                        >
                          <CalendarPlus className="size-3.5" />
                          Review in Declare Event Form
                        </Button>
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
              {isThinking ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Send className="size-4" />
              )}
            </Button>
          </form>
        </SheetContent>
      </Sheet>

      {/* Pre-filled Declare Event Modal (user must review and manually click Submit) */}
      <DeclareEventDialog
        open={declareModalOpen}
        onOpenChange={setDeclareModalOpen}
        initialValues={draftEventValues}
        description="Review the AI-extracted event details below and click Submit to save to the database."
      />
    </>
  )
}
