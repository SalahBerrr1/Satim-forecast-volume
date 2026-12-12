"use client"

import * as React from "react"
import { Save, ShieldCheck, Bell, Sliders } from "lucide-react"
import { toast } from "sonner"
import { useRole } from "@/components/providers/role-provider"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

export function SettingsView() {
  const { role, roleConfig } = useRole()
  const [varianceLimit, setVarianceLimit] = React.useState("12")
  const [forecastHorizon, setForecastHorizon] = React.useState("14")
  const [webhookUrl, setWebhookUrl] = React.useState(
    "https://ops.atlasbank.example/webhooks/sitam-alerts"
  )

  const canEditPolicy = role !== "Bank User"

  const handleSave = (section) => {
    toast.success(`${section} settings saved`, {
      description: `Applied under role: ${roleConfig.label}`,
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="font-display text-[38px] leading-[1.05] font-normal tracking-[-0.015em] sm:text-[42px]">Settings</h1>
          <Badge variant="secondary">{roleConfig.label}</Badge>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage forecasting parameters, role permissions, and alert delivery for{" "}
          {roleConfig.institution}.
        </p>
      </div>

      <Tabs defaultValue="thresholds" className="gap-4">
        <TabsList>
          <TabsTrigger value="thresholds" className="gap-1.5">
            <Sliders className="size-3.5" />
            Forecast & Thresholds
          </TabsTrigger>
          <TabsTrigger value="notifications" className="gap-1.5">
            <Bell className="size-3.5" />
            Notifications
          </TabsTrigger>
          <TabsTrigger value="access" className="gap-1.5">
            <ShieldCheck className="size-3.5" />
            Role Access
          </TabsTrigger>
        </TabsList>

        <TabsContent value="thresholds">
          <Card>
            <CardHeader>
              <CardTitle>Forecasting & Anomaly Thresholds</CardTitle>
              <CardDescription>
                Configure variance triggers and rolling forecast horizons.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="variance-limit"
                  className="text-xs font-medium text-foreground"
                >
                  Anomaly Variance Trigger (%)
                </label>
                <Input
                  id="variance-limit"
                  type="number"
                  value={varianceLimit}
                  disabled={!canEditPolicy}
                  onChange={(e) => setVarianceLimit(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Trigger a warning alert when actual volume deviates past this threshold.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="forecast-horizon"
                  className="text-xs font-medium text-foreground"
                >
                  Default Forecast Horizon (Days)
                </label>
                <Input
                  id="forecast-horizon"
                  type="number"
                  value={forecastHorizon}
                  disabled={!canEditPolicy}
                  onChange={(e) => setForecastHorizon(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Number of forward days computed during scheduled model runs.
                </p>
              </div>
            </CardContent>
            <CardFooter className="justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {canEditPolicy
                  ? `Editing enabled for ${roleConfig.label}.`
                  : "Read-only for Bank User role. Switch roles in Topbar to edit."}
              </span>
              <Button
                size="sm"
                className="gap-1.5"
                disabled={!canEditPolicy}
                onClick={() => handleSave("Forecast & threshold")}
              >
                <Save className="size-3.5" />
                Save Changes
              </Button>
            </CardFooter>
          </Card>
        </TabsContent>

        <TabsContent value="notifications">
          <Card>
            <CardHeader>
              <CardTitle>Alert Routing & Webhooks</CardTitle>
              <CardDescription>
                Deliver critical transaction volume alerts to your operations desk.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="webhook-url"
                  className="text-xs font-medium text-foreground"
                >
                  Operations Webhook Endpoint
                </label>
                <Input
                  id="webhook-url"
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                />
              </div>
            </CardContent>
            <CardFooter className="justify-end">
              <Button
                size="sm"
                className="gap-1.5"
                onClick={() => handleSave("Notification")}
              >
                <Save className="size-3.5" />
                Save Endpoint
              </Button>
            </CardFooter>
          </Card>
        </TabsContent>

        <TabsContent value="access">
          <Card>
            <CardHeader>
              <CardTitle>Active Role Capabilities</CardTitle>
              <CardDescription>
                Permissions currently active for <strong>{roleConfig.label}</strong> (
                {roleConfig.scope}).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2.5 text-sm">
                {roleConfig.permissions.map((perm) => (
                  <li
                    key={perm}
                    className="flex items-center gap-2.5 rounded-lg border bg-muted/40 px-3 py-2"
                  >
                    <ShieldCheck className="size-4 shrink-0 text-primary" />
                    <span>{perm}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
