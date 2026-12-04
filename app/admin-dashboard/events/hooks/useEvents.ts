"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { readAdminListUrl, writeAdminListUrl, parseAdminListPage, listenForAdminListNavigation } from "@/lib/admin-list-url"
import { toast } from "@/hooks/use-toast"
import * as api from "../services/events.api"
import type { Event, Category } from "../types/event.types"
import { getOrganizerDisplay, getCategoryDisplay } from "../types/event.types"
import { getAssignmentName } from "../event-assignment"

const PAGE_SIZE = 15
const EVENTS_LIST_STATE_KEY = "admin:events:listState"

function normalizeStatusLabel(status: unknown): Event["status"] {
  const raw = String(status ?? "").trim().toUpperCase()
  switch (raw) {
    case "PUBLISHED":
    case "APPROVED":
      return "Approved"
    case "PENDING_APPROVAL":
    case "PENDING REVIEW":
    case "PENDING_REVIEW":
      return "Pending Review"
    case "REJECTED":
      return "Rejected"
    case "CANCELLED":
    case "FLAGGED":
      return "Flagged"
    case "DRAFT":
    default:
      return "Draft"
  }
}

function normalizeEvent(raw: any): Event {
  const organizerDetails = raw.organizer && typeof raw.organizer === "object" ? raw.organizer : raw.organizerDetails ?? null
  const venueDetails = raw.venue && typeof raw.venue === "object" ? raw.venue : raw.venueDetails ?? null
  const organizerStr = organizerDetails ? getAssignmentName(organizerDetails, "organizers") : getOrganizerDisplay(raw.organizer)
  const categoryVal = Array.isArray(raw.category)
    ? raw.category
    : typeof raw.category === "string" && raw.category.trim()
      ? [raw.category.trim()]
      : []
  const categoryStr = categoryVal.length > 0 ? categoryVal : getCategoryDisplay(raw.category)
  return {
    ...raw,
    organizer: organizerStr,
    organizerId: raw.organizerId ?? organizerDetails?.id ?? "",
    venueId: raw.venueId === null ? null : raw.venueId ?? venueDetails?.id ?? null,
    organizerDetails,
    venueDetails: raw.venueId === null ? null : venueDetails,
    category: categoryStr,
    date: raw.startDate ?? raw.date ?? "",
    endDate: raw.endDate ?? "",
    location: raw.city ?? raw.location ?? raw.venue ?? "",
    country: typeof raw.country === "string" ? raw.country : "",
    venue: typeof raw.venue === "string" ? raw.venue : (raw.venue?.venueName ?? raw.venue?.name ?? ""),
    organizerEmail:
      raw.organizer && typeof raw.organizer === "object"
        ? ((raw.organizer as { email?: string }).email ?? null)
        : organizerDetails?.email ?? raw.organizerEmail ?? null,
    status: normalizeStatusLabel(raw.status),
    attendees: raw.currentAttendees ?? raw.attendees ?? 0,
    maxCapacity: raw.maxAttendees ?? raw.maxCapacity ?? 0,
    featured: raw.featured ?? raw.isFeatured ?? false,
    vip: raw.vip ?? raw.isVIP ?? false,
    isPublic: raw.isPublic ?? true,
    isVerified: !!raw.isVerified,
    verifiedAt: raw.verifiedAt ?? null,
    verifiedBy: raw.verifiedBy ?? null,
    verifiedBadgeImage: raw.verifiedBadgeImage ?? null,
  }
}

export function useEvents() {
  const [events, setEvents] = useState<Event[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [countries, setCountries] = useState<api.AdminCountry[]>([])
  const [loading, setLoading] = useState(true)
  const [categoriesLoading, setCategoriesLoading] = useState(true)
  const [searchTerm, setSearchTerm] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [selectedStatus, setSelectedStatus] = useState("all")
  const [selectedCategory, setSelectedCategory] = useState("all")
  const [selectedCountry, setSelectedCountry] = useState("all")
  const [activeTab, setActiveTab] = useState("all")
  const [page, setPage] = useState(1)
  const [listStateRestored, setListStateRestored] = useState(false)
  const [pagination, setPagination] = useState<api.EventPagination>({
    page: 1,
    limit: PAGE_SIZE,
    total: 0,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false,
  })
  const [stats, setStats] = useState<api.EventStats>({
    total: 0,
    approved: 0,
    rejected: 0,
    pending: 0,
    featured: 0,
    vip: 0,
    live: 0,
    upcoming: 0,
    ended: 0,
  })
  const [selectedEvent, setSelectedEvent] = useState<Event | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const [isVerifyDialogOpen, setIsVerifyDialogOpen] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [mailCandidates, setMailCandidates] = useState<api.EventMailCandidate[]>([])
  const [sendingMail, setSendingMail] = useState(false)
  const [sendingMailFor, setSendingMailFor] = useState<string | null>(null)
  const fetchIdRef = useRef(0)
  const eventFetchControllerRef = useRef<AbortController | null>(null)
  const editRequestIdRef = useRef(0)

  // Restore the explicit URL or saved list before requesting any events.
  useEffect(() => {
    const restore = () => {
      let saved = { page: 1, search: "", status: "all", category: "all", country: "all", tab: "all" }
      try {
        saved = { ...saved, ...JSON.parse(sessionStorage.getItem(EVENTS_LIST_STATE_KEY) || "{}") }
      } catch {
        /* ignore malformed/blocked storage */
      }
      const state = readAdminListUrl("events") ?? saved
      const search = typeof state.search === "string" ? state.search : ""
      setPage(parseAdminListPage(state.page))
      setSearchTerm(search)
      setDebouncedSearch(search.trim())
      setSelectedStatus(typeof state.status === "string" && state.status ? state.status : "all")
      setSelectedCategory(typeof state.category === "string" && state.category ? state.category : "all")
      setSelectedCountry(typeof state.country === "string" && state.country ? state.country : "all")
      setActiveTab(typeof state.tab === "string" && state.tab ? state.tab : "all")
      setListStateRestored(true)
    }
    restore()
    return listenForAdminListNavigation("events", restore)
  }, [])

  useEffect(() => {
    if (!listStateRestored) return
    try {
      sessionStorage.setItem(
        EVENTS_LIST_STATE_KEY,
        JSON.stringify({
          page,
          search: debouncedSearch,
          status: selectedStatus,
          category: selectedCategory,
          country: selectedCountry,
          tab: activeTab,
        }),
      )
    } catch {
      /* ignore blocked/full storage */
    }
    writeAdminListUrl("events", {
      page, search: debouncedSearch, status: selectedStatus,
      category: selectedCategory, country: selectedCountry, tab: activeTab,
    })
  }, [page, debouncedSearch, selectedStatus, selectedCategory, selectedCountry, activeTab, listStateRestored])

  useEffect(() => {
    if (!listStateRestored || searchTerm.trim() === debouncedSearch) return
    const t = setTimeout(() => {
      setDebouncedSearch(searchTerm.trim())
      setPage(1)
    }, 350)
    return () => clearTimeout(t)
  }, [searchTerm, debouncedSearch, listStateRestored])

  const fetchStats = useCallback(async () => {
    try {
      const res = await api.getEventStats()
      if (res.stats) setStats(res.stats)
    } catch (error) {
      console.error("Error fetching event stats:", error)
    }
  }, [])

  const fetchEvents = useCallback(async () => {
    const fetchId = ++fetchIdRef.current
    eventFetchControllerRef.current?.abort()
    const controller = new AbortController()
    eventFetchControllerRef.current = controller
    try {
      setLoading(true)
      const data = await api.getEvents({
        page,
        limit: PAGE_SIZE,
        search: debouncedSearch || undefined,
        tab: activeTab === "send-email" ? undefined : activeTab,
        category: selectedCategory !== "all" ? selectedCategory : undefined,
        country: selectedCountry !== "all" ? selectedCountry : undefined,
        status: selectedStatus !== "all" ? selectedStatus : undefined,
        signal: controller.signal,
      })
      if (fetchId !== fetchIdRef.current) return
      const list = data.events ?? data.data?.events ?? []
      setEvents((Array.isArray(list) ? list : []).map(normalizeEvent))
      if (data.pagination) {
        const lastPage = Math.max(1, data.pagination.totalPages)
        if (page > lastPage) setPage(lastPage)
        setPagination(data.pagination)
      }
    } catch (error) {
      if (controller.signal.aborted || fetchId !== fetchIdRef.current) return
      console.error("Error fetching events:", error)
      toast({ title: "Error", description: "Failed to load events", variant: "destructive" })
    } finally {
      if (fetchId === fetchIdRef.current) {
        setLoading(false)
        if (eventFetchControllerRef.current === controller) eventFetchControllerRef.current = null
      }
    }
  }, [page, debouncedSearch, activeTab, selectedCategory, selectedCountry, selectedStatus])

  const fetchCategories = useCallback(async () => {
    try {
      const [catData, countryData] = await Promise.all([
        api.getEventCategories(),
        api.getCountries(),
      ])
      const list = Array.isArray(catData) ? catData : (catData as any)?.data ?? []
      setCategories(list)
      setCountries(countryData.filter((c) => c.isActive !== false))
    } catch (error) {
      console.error("Error fetching categories:", error)
      setCategories([])
      setCountries([])
    } finally {
      setCategoriesLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!listStateRestored) return
    if (activeTab === "send-email" || activeTab === "email-verified") {
      setLoading(false)
      return
    }
    void fetchEvents()
    return () => {
      fetchIdRef.current += 1
      eventFetchControllerRef.current?.abort()
      eventFetchControllerRef.current = null
    }
  }, [fetchEvents, activeTab, listStateRestored])

  useEffect(() => {
    void fetchStats()
  }, [fetchStats])

  useEffect(() => {
    void fetchCategories()
  }, [fetchCategories])

  const fetchMailCandidates = useCallback(async () => {
    try {
      const res = await api.getEventMailCandidates()
      setMailCandidates(
        Array.isArray(res?.data)
          ? res.data.map((row) => ({
              ...row,
              emailVerified: !!row.emailVerified,
            }))
          : [],
      )
    } catch (error) {
      console.error("Error fetching mail candidates:", error)
      setMailCandidates([])
    }
  }, [])

  useEffect(() => {
    void fetchMailCandidates()
  }, [fetchMailCandidates])

  const mailOrganizerCounts = api.countMailOrganizersByVerification(mailCandidates)

  const eventCounts = {
    all: stats.total,
    pending: stats.pending,
    approved: stats.approved,
    flagged: 0,
    featured: stats.featured,
    vip: stats.vip,
    verified: 0,
    mail: mailOrganizerCounts.unverified,
    emailVerified: mailOrganizerCounts.verified,
    live: stats.live,
    upcoming: stats.upcoming,
    ended: stats.ended,
  }

  const handlePageChange = useCallback((nextPage: number) => {
    setPage(nextPage)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }, [])

  const handleTabChange = useCallback((tab: string) => {
    setActiveTab(tab)
    setPage(1)
  }, [])

  const refreshAfterMutation = useCallback(async () => {
    await Promise.all([fetchEvents(), fetchStats()])
  }, [fetchEvents, fetchStats])

  const handleStatusChange = useCallback(
    async (eventId: string, newStatus: Event["status"]) => {
      try {
        const result = await api.updateEvent(eventId, { status: newStatus })
        const updated = (result as any)?.data ?? (result as any)?.event
        setEvents((prev) =>
          prev.map((e) =>
            e.id === eventId
              ? {
                  ...e,
                  status: newStatus,
                  isVerified: updated?.isVerified ?? e.isVerified,
                  verifiedBadgeImage: updated?.verifiedBadgeImage ?? e.verifiedBadgeImage,
                  verifiedAt: updated?.verifiedAt ?? e.verifiedAt,
                  verifiedBy: updated?.verifiedBy ?? e.verifiedBy,
                }
              : e
          )
        )
        toast({ title: "Status Updated", description: `Event status changed to ${newStatus}` })
        void fetchStats()
      } catch (error) {
        console.error("Failed to update event status:", error)
        toast({ title: "Error", description: "Failed to update event status", variant: "destructive" })
      }
    },
    [fetchStats]
  )

  const handleFeatureToggle = useCallback(
    async (eventId: string, current: boolean) => {
      try {
        await api.updateEvent(eventId, { featured: !current })
        setEvents((prev) => prev.map((e) => (e.id === eventId ? { ...e, featured: !current } : e)))
        void fetchStats()
      } catch (error) {
        console.error("Failed to toggle featured:", error)
      }
    },
    [fetchStats]
  )

  const handleVipToggle = useCallback(
    async (eventId: string, current: boolean) => {
      try {
        await api.updateEvent(eventId, { vip: !current })
        setEvents((prev) => prev.map((e) => (e.id === eventId ? { ...e, vip: !current } : e)))
        void fetchStats()
      } catch (error) {
        console.error("Failed to toggle VIP:", error)
      }
    },
    [fetchStats]
  )

  const handlePublicToggle = useCallback(async (eventId: string, current: boolean) => {
    try {
      await api.updateEvent(eventId, { isPublic: !current })
      setEvents((prev) => prev.map((e) => (e.id === eventId ? { ...e, isPublic: !current } : e)))
    } catch (error) {
      console.error("Failed to toggle public flag:", error)
    }
  }, [])

  const handleVerifyToggle = useCallback(
    async (event: Event, verify: boolean, customBadge?: File) => {
      try {
        setVerifying(true)
        const result = await api.verifyEvent(event.id, verify, customBadge)
        const u = (result as { data?: Record<string, unknown> })?.data
        setEvents((prev) =>
          prev.map((e) => {
            if (e.id !== event.id) return e
            if (!u) {
              return {
                ...e,
                isVerified: verify,
                verifiedAt: verify ? new Date().toISOString() : null,
                verifiedBy: verify ? e.verifiedBy : null,
                verifiedBadgeImage: verify ? e.verifiedBadgeImage : null,
              }
            }
            const at = u.verifiedAt
            return {
              ...e,
              isVerified: !!u.isVerified,
              verifiedAt:
                at == null ? null : typeof at === "string" ? at : new Date(at as Date).toISOString(),
              verifiedBy: (u.verifiedBy as string | null) ?? null,
              verifiedBadgeImage: (u.verifiedBadgeImage as string | null) ?? null,
            }
          })
        )
        setIsVerifyDialogOpen(false)
        toast({
          title: verify ? "Event Verified" : "Verification Removed",
          description: verify ? "Event has been marked as verified" : "Event verification has been removed",
        })
      } catch (error) {
        toast({
          title: "Error",
          description: error instanceof Error ? error.message : "Failed to update verification",
          variant: "destructive",
        })
      } finally {
        setVerifying(false)
      }
    },
    []
  )

  const handleDeleteEvent = useCallback(
    async (eventId: string) => {
      if (!confirm("Are you sure you want to delete this event?")) return
      try {
        await api.deleteEvent(eventId)
        setEvents((prev) => prev.filter((e) => e.id !== eventId))
        toast({ title: "Event Deleted", description: "Event has been deleted successfully" })
        await refreshAfterMutation()
      } catch (error) {
        toast({
          title: "Error",
          description: error instanceof Error ? error.message : "Failed to delete event",
          variant: "destructive",
        })
      }
    },
    [refreshAfterMutation]
  )

  const handleApproveEvent = useCallback(
    async (eventId: string) => {
      try {
        await api.approveEvent(eventId)
        setEvents((prev) =>
          prev.map((e) =>
            e.id === eventId ? { ...e, status: "Approved", isPublic: true, isVerified: true } : e
          )
        )
        toast({
          title: "Event Approved",
          description: "Event is published and will appear on the public events page",
        })
        await refreshAfterMutation()
      } catch (error) {
        toast({
          title: "Error",
          description: error instanceof Error ? error.message : "Failed to approve event",
          variant: "destructive",
        })
      }
    },
    [refreshAfterMutation]
  )

  const handleBulkApproveEvents = useCallback(
    async (eventIds: string[]) => {
      if (!Array.isArray(eventIds) || eventIds.length === 0) return
      try {
        const result = await api.bulkApproveEvents(eventIds)
        const approvedCount = result.approved ?? eventIds.length
        const ok = new Set(eventIds)
        setEvents((prev) =>
          prev.map((e) =>
            ok.has(e.id) ? { ...e, status: "Approved", isPublic: true, isVerified: true } : e
          )
        )
        toast({
          title: "Events Approved",
          description: `${approvedCount} event(s) approved and published`,
        })
        await refreshAfterMutation()
      } catch (error) {
        toast({
          title: "Error",
          description: error instanceof Error ? error.message : "Failed to approve events",
          variant: "destructive",
        })
      }
    },
    [refreshAfterMutation]
  )

  const handleBulkDeleteEvents = useCallback(
    async (eventIds: string[]) => {
      if (!Array.isArray(eventIds) || eventIds.length === 0) return
      try {
        const results = await Promise.allSettled(eventIds.map((id) => api.deleteEvent(id)))
        const succeededIds = eventIds.filter((_, i) => results[i]?.status === "fulfilled")
        const failed = eventIds.length - succeededIds.length
        if (succeededIds.length > 0) {
          const ok = new Set(succeededIds)
          setEvents((prev) => prev.filter((e) => !ok.has(e.id)))
        }
        if (failed === 0) {
          toast({
            title: "Events Deleted",
            description: `${succeededIds.length} event(s) deleted successfully`,
          })
        } else if (succeededIds.length === 0) {
          toast({
            title: "Error",
            description: "Failed to delete selected events",
            variant: "destructive",
          })
        } else {
          toast({
            title: "Partial delete",
            description: `Deleted ${succeededIds.length}, failed ${failed}`,
            variant: "destructive",
          })
        }
        await refreshAfterMutation()
      } catch (error) {
        toast({
          title: "Error",
          description: error instanceof Error ? error.message : "Failed to delete events",
          variant: "destructive",
        })
      }
    },
    [refreshAfterMutation]
  )

  const handleEditEvent = useCallback(async (event: Event) => {
    const requestId = ++editRequestIdRef.current
    setLoading(true)
    try {
      const result = await api.getEventById(event.id)
      if (requestId !== editRequestIdRef.current) return
      if (!result.data || typeof result.data !== "object") throw new Error("Could not load event details")
      setSelectedEvent(normalizeEvent({ ...event, ...result.data }))
      setIsEditing(true)
    } catch (error) {
      if (requestId === editRequestIdRef.current) {
        toast({ title: "Error", description: error instanceof Error ? error.message : "Could not load event details", variant: "destructive" })
      }
    } finally {
      if (requestId === editRequestIdRef.current) setLoading(false)
    }
  }, [])

  const handleSaveEvent = useCallback(
    (updatedEvent: Event) => {
      setEvents((prev) =>
        prev.map((e) => (e.id === updatedEvent.id ? normalizeEvent(updatedEvent as any) : e))
      )
      setIsEditing(false)
      setSelectedEvent(null)
      toast({ title: "Event Updated", description: "Event details have been saved successfully" })
      void refreshAfterMutation()
    },
    [refreshAfterMutation]
  )

  const handleCancelEdit = useCallback(() => {
    setIsEditing(false)
    setSelectedEvent(null)
  }, [])

  const handleVerifyEvent = useCallback((event: Event) => {
    setSelectedEvent(event)
    setIsVerifyDialogOpen(true)
  }, [])

  const handleSendListingEmail = useCallback(async (organizerEmail: string, eventTitles: string[]) => {
    try {
      setSendingMail(true)
      setSendingMailFor(organizerEmail.toLowerCase())
      await api.sendEventListingEmail(organizerEmail, eventTitles)
      toast({ title: "Email sent", description: `Listing mail sent to ${organizerEmail}` })
    } catch (error) {
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to send email",
        variant: "destructive",
      })
    } finally {
      setSendingMail(false)
      setSendingMailFor(null)
    }
  }, [])

  const handleSendListingEmailBulk = useCallback(
    async (items: Array<{ organizerEmail: string; eventTitles: string[] }>) => {
      if (!Array.isArray(items) || items.length === 0) return
      try {
        setSendingMail(true)
        setSendingMailFor(null)
        const results = await Promise.allSettled(
          items.map((item) => api.sendEventListingEmail(item.organizerEmail, item.eventTitles))
        )
        const successCount = results.filter((r) => r.status === "fulfilled").length
        const failedCount = results.length - successCount
        if (successCount > 0) {
          toast({
            title: "Bulk mail sent",
            description:
              failedCount > 0
                ? `${successCount} sent, ${failedCount} failed`
                : `${successCount} organizer mails sent successfully`,
          })
        }
        if (failedCount > 0) {
          toast({
            title: "Some mails failed",
            description: `${failedCount} organizer mail(s) could not be sent`,
            variant: "destructive",
          })
        }
      } finally {
        setSendingMail(false)
        setSendingMailFor(null)
      }
    },
    []
  )

  return {
    events,
    categories,
    loading,
    categoriesLoading,
    searchTerm,
    setSearchTerm,
    selectedStatus,
    setSelectedStatus: (value: string) => {
      setSelectedStatus(value)
      setPage(1)
    },
    selectedCategory,
    setSelectedCategory: (value: string) => {
      setSelectedCategory(value)
      setPage(1)
    },
    countries,
    selectedCountry,
    setSelectedCountry: (value: string) => {
      setSelectedCountry(value)
      setPage(1)
    },
    activeTab,
    setActiveTab: handleTabChange,
    page,
    pagination,
    eventCounts,
    mailCandidates,
    sendingMail,
    sendingMailFor,
    selectedEvent,
    isEditing,
    isVerifyDialogOpen,
    setIsVerifyDialogOpen,
    verifying,
    fetchEvents,
    fetchCategories,
    handlePageChange,
    handleStatusChange,
    handleFeatureToggle,
    handleVipToggle,
    handlePublicToggle,
    handleVerifyToggle,
    handleDeleteEvent,
    handleBulkDeleteEvents,
    handleApproveEvent,
    handleBulkApproveEvents,
    handleEditEvent,
    handleSaveEvent,
    handleCancelEdit,
    handleVerifyEvent,
    handleSendListingEmail,
    handleSendListingEmailBulk,
  }
}
