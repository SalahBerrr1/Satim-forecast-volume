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
  Mic,
  Square,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

const VOICE_LANGUAGES = [
  { code: "en-US", label: "English", display: "English (en-US)" },
  { code: "ar-SA", label: "Arabic", display: "Arabic (ar-SA)" },
  { code: "ar-DZ", label: "Darija", display: "Darija (ar-DZ)" },
]

const VOICE_LANGUAGE_ITEMS = VOICE_LANGUAGES.reduce((acc, item) => {
  acc[item.code] = item.label
  return acc
}, {})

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

const subscribeNoop = () => () => {}

function getSpeechSupportSnapshot() {
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
}

function getServerSpeechSupportSnapshot() {
  return false
}

export function AiAssistantSheet() {
  const [open, setOpen] = React.useState(false)
  const [input, setInput] = React.useState("")
  const [messages, setMessages] = React.useState(INITIAL_MESSAGES)
  const [isThinking, setIsThinking] = React.useState(false)
  const [isRecording, setIsRecording] = React.useState(false)
  const [voiceLang, setVoiceLang] = React.useState("en-US")
  const [activeRecognitionLang, setActiveRecognitionLang] = React.useState(null)
  const [copiedId, setCopiedId] = React.useState(null)
  const [declareModalOpen, setDeclareModalOpen] = React.useState(false)
  const [draftEventValues, setDraftEventValues] = React.useState(null)

  const isSpeechSupported = React.useSyncExternalStore(
    subscribeNoop,
    getSpeechSupportSnapshot,
    getServerSpeechSupportSnapshot
  )

  const scrollEndRef = React.useRef(null)
  const nextIdRef = React.useRef(1)
  const recognitionRef = React.useRef(null)
  const isRecordingRef = React.useRef(false)
  const finalTranscriptRef = React.useRef("")
  const sessionFinalRef = React.useRef("")
  const latestCombinedRef = React.useRef("")
  const sendMessageRef = React.useRef(null)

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

  React.useEffect(() => {
    sendMessageRef.current = sendMessage
  })

  React.useEffect(() => {
    return () => {
      isRecordingRef.current = false
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort()
        } catch {
          // Ignore abort errors during unmount
        }
        recognitionRef.current = null
      }
    }
  }, [])

  const activeVoiceLang =
    VOICE_LANGUAGES.find((lang) => lang.code === voiceLang) ||
    VOICE_LANGUAGES[0]

  function startContinuousRecognition(langToUse) {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRecognition) return

    let lowConfidenceOnDarija = false

    try {
      const recognition = new SpeechRecognition()
      recognition.lang = langToUse
      recognition.continuous = true
      recognition.interimResults = true

      recognitionRef.current = recognition
      setActiveRecognitionLang(langToUse)

      recognition.onstart = () => {
        setIsRecording(true)
      }

      recognition.onresult = (event) => {
        let currentSessionFinal = ""
        let currentInterim = ""
        let confidenceSum = 0
        let confidenceCount = 0

        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i]
          const alt = result[0]
          const chunk = alt?.transcript || ""
          if (result.isFinal) {
            currentSessionFinal += chunk
            if (typeof alt?.confidence === "number" && alt.confidence > 0) {
              confidenceSum += alt.confidence
              confidenceCount += 1
            }
          } else {
            currentInterim += chunk
          }
        }

        if (
          langToUse === "ar-DZ" &&
          confidenceCount > 0 &&
          confidenceSum / confidenceCount < 0.6
        ) {
          lowConfidenceOnDarija = true
        }

        sessionFinalRef.current = currentSessionFinal.trim()

        const combined = [
          finalTranscriptRef.current,
          sessionFinalRef.current,
          currentInterim.trim(),
        ]
          .filter(Boolean)
          .join(" ")
          .trim()

        latestCombinedRef.current = combined
        // Show live accumulated + interim text in input without auto-submitting
        setInput(combined)
      }

      recognition.onerror = (event) => {
        if (event.error === "not-allowed") {
          isRecordingRef.current = false
          setIsRecording(false)
          setActiveRecognitionLang(null)
          recognitionRef.current = null
          toast.error("Microphone permission denied", {
            description:
              "Allow microphone access in your browser to use voice input.",
          })
          return
        }

        // Ignore transient no-speech / network hiccups while recording; onend will reconnect
        if (
          event.error !== "no-speech" &&
          event.error !== "aborted" &&
          !isRecordingRef.current
        ) {
          toast.error("Voice recognition error", {
            description: `Could not capture speech (${event.error}).`,
          })
        }
      }

      recognition.onend = () => {
        // Commit this session's finalized text into the accumulated buffer
        if (sessionFinalRef.current) {
          finalTranscriptRef.current = [
            finalTranscriptRef.current,
            sessionFinalRef.current,
          ]
            .filter(Boolean)
            .join(" ")
            .trim()
          sessionFinalRef.current = ""
        }

        // Bypass browser silence timeout: keep listening while user hasn't clicked Stop
        if (isRecordingRef.current) {
          const nextLang =
            langToUse === "ar-DZ" && lowConfidenceOnDarija
              ? "fr-FR"
              : langToUse
          if (nextLang !== langToUse) {
            recognitionRef.current = null
            startContinuousRecognition(nextLang)
            return
          }
          try {
            recognition.start()
          } catch {
            recognitionRef.current = null
            startContinuousRecognition(langToUse)
          }
          return
        }

        // User manually clicked Stop: finalize and submit accumulated transcript
        recognitionRef.current = null
        setIsRecording(false)
        setActiveRecognitionLang(null)

        const fullTranscript = (
          finalTranscriptRef.current || latestCombinedRef.current
        ).trim()

        finalTranscriptRef.current = ""
        sessionFinalRef.current = ""
        latestCombinedRef.current = ""

        if (fullTranscript) {
          setInput(fullTranscript)
          sendMessageRef.current?.(fullTranscript)
        }
      }

      recognition.start()
    } catch {
      isRecordingRef.current = false
      setIsRecording(false)
      setActiveRecognitionLang(null)
      toast.error("Unable to start voice input")
    }
  }

  const handleToggleVoiceInput = () => {
    if (!isSpeechSupported) {
      toast.error("Voice input not supported")
      return
    }

    if (isRecording) {
      // User manually clicked Stop -> allow onend to submit accumulated transcript
      isRecordingRef.current = false
      setIsRecording(false)
      try {
        recognitionRef.current?.stop()
      } catch {
        setActiveRecognitionLang(null)
      }
      return
    }

    // Start a fresh continuous recording session
    isRecordingRef.current = true
    finalTranscriptRef.current = input.trim()
    sessionFinalRef.current = ""
    latestCombinedRef.current = input.trim()
    setIsRecording(true)
    startContinuousRecognition(voiceLang)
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

          {/* Live Listening Indicator */}
          {isRecording && (
            <div className="flex items-center justify-between border-t border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-700 dark:text-red-300">
              <span className="inline-flex items-center gap-2 font-medium">
                <span className="size-2 animate-ping rounded-full bg-red-500" />
                {activeRecognitionLang === "fr-FR" && voiceLang === "ar-DZ"
                  ? "Listening in Darija (fr-FR fallback) — click Stop to send"
                  : `Listening in ${activeVoiceLang.label}... Click Stop to send`}
              </span>
              <button
                type="button"
                onClick={handleToggleVoiceInput}
                className="font-semibold underline hover:opacity-80"
              >
                Stop &amp; Send
              </button>
            </div>
          )}

          {/* Chat Input Composer */}
          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-1.5 border-t bg-background p-3.5"
          >
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                isRecording
                  ? `Listening in ${activeVoiceLang.label}...`
                  : "e.g., I have a promo next Friday"
              }
              aria-label="Message AI Assistant"
              className="h-9 flex-1"
              disabled={isThinking}
            />
            {isSpeechSupported ? (
              <>
                <Select
                  items={VOICE_LANGUAGE_ITEMS}
                  value={voiceLang}
                  onValueChange={(nextLang) => {
                    if (nextLang) setVoiceLang(nextLang)
                  }}
                  disabled={isThinking || isRecording}
                >
                  <SelectTrigger
                    size="sm"
                    className="h-9 w-[96px] shrink-0 px-2.5 text-xs"
                    aria-label="Voice recognition language"
                    title={`Voice language: ${activeVoiceLang.display}`}
                  >
                    <SelectValue placeholder="Language">
                      {activeVoiceLang.label}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent
                    align="end"
                    side="top"
                    alignItemWithTrigger={false}
                    className="z-[60] min-w-[160px]"
                  >
                    {VOICE_LANGUAGES.map((lang) => (
                      <SelectItem key={lang.code} value={lang.code}>
                        {lang.display}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="icon-lg"
                  variant="outline"
                  disabled={isThinking}
                  onClick={handleToggleVoiceInput}
                  title={
                    isRecording
                      ? `Stop recording & send (${activeVoiceLang.label})`
                      : `Speak in ${activeVoiceLang.label}`
                  }
                  aria-label={
                    isRecording
                      ? "Stop voice recording and send"
                      : `Start voice input in ${activeVoiceLang.label}`
                  }
                  className={cn(
                    "shrink-0 transition-colors",
                    isRecording
                      ? "animate-pulse border-red-500 bg-red-500/15 text-red-600 hover:bg-red-500/20 hover:text-red-700 dark:text-red-400"
                      : "hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                  )}
                >
                  {isRecording ? (
                    <Square className="size-3.5 fill-current" />
                  ) : (
                    <Mic className="size-4" />
                  )}
                </Button>
              </>
            ) : (
              <span
                title="Voice input not supported"
                className="shrink-0 cursor-not-allowed rounded-md border border-dashed px-2 py-1 text-[11px] text-muted-foreground"
              >
                No Mic
              </span>
            )}
            <Button
              type="submit"
              size="icon-lg"
              disabled={!input.trim() || isThinking || isRecording}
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
