"use client"

import { useEffect, useState, useMemo, useCallback, useRef } from "react"
import Image from "next/image"
import Link from "next/link"
import { MapPin } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { apiFetch } from "@/lib/api"
import { eventPublicPath } from "@/lib/event-path"

type RelatedEvent = {
    thumbnail: string | undefined
    id: string
    title: string
    slug?: string
    city?: string
    startDate: string
    endDate?: string
    image?: string
    categories?: string[]
    _id?: string
    organizerPlanTier?: string
    venue?: { venueCity?: string }
    location?: { city?: string }
}

type Props = {
    currentEventId: string
    categories: string[] | undefined
}

/** Higher = preferred in "You May Also Like": platinum → gold → silver → rest. */
function planTierRank(tier: string | undefined): number {
    switch ((tier || "").toLowerCase()) {
        case "platinum":
            return 3
        case "gold":
            return 2
        case "silver":
            return 1
        default:
            return 0
    }
}

function startDateMs(event: RelatedEvent): number {
    const t = event.startDate ? Date.parse(event.startDate) : Number.NaN
    return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY
}

/** Platinum → Gold → Silver → rest; within the same tier, nearest start date first. */
function sortRelatedByPlanTier(events: RelatedEvent[]): RelatedEvent[] {
    return [...events].sort((a, b) => {
        const tierDiff = planTierRank(b.organizerPlanTier) - planTierRank(a.organizerPlanTier)
        if (tierDiff !== 0) return tierDiff
        return startDateMs(a) - startDateMs(b)
    })
}

function relatedEventCity(event: RelatedEvent): string | undefined {
    const city =
        event.city ||
        event.venue?.venueCity ||
        event.location?.city ||
        ""
    const trimmed = city.trim()
    return trimmed || undefined
}

export function EventPageRelatedEvents({ currentEventId, categories }: Props) {
    const [relatedEvents, setRelatedEvents] = useState<RelatedEvent[]>([])
    const [loading, setLoading] = useState(true)
    const [hasFetched, setHasFetched] = useState(false)
    // NEW
    const [currentPage, setCurrentPage] = useState(0)
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

    const categoryStrings = useMemo(() => {
        const getCategoryString = (category: any): string | null => {
            if (!category) return null
            if (typeof category === 'string') return category
            if (typeof category === 'object') {
                if (category.name && typeof category.name === 'string') return category.name
                if (category.title && typeof category.title === 'string') return category.title
                if (category.value && typeof category.value === 'string') return category.value
            }
            return null
        }

        if (!categories || !Array.isArray(categories) || categories.length === 0) return []
        const strings: string[] = []
        for (const cat of categories) {
            const catStr = getCategoryString(cat)
            if (catStr && !strings.includes(catStr)) {
                strings.push(catStr)
            }
        }
        return strings
    }, [categories])

    const fetchAllEvents = useCallback(async (): Promise<RelatedEvent[]> => {
        try {
            const data = await apiFetch<{ events?: RelatedEvent[]; data?: RelatedEvent[] }>(
                `/api/events?limit=24&sort=ranked&excludePast=true`,
                { auth: false }
            )

            let events: RelatedEvent[] = []
            if (data?.events && Array.isArray(data.events)) {
                events = data.events
            } else if (data?.data && Array.isArray(data.data)) {
                events = data.data
            } else if (Array.isArray(data)) {
                events = data
            }

            return sortRelatedByPlanTier(
                events.filter((e) => {
                    const eventId = e.id || e._id
                    return eventId !== currentEventId
                }),
            )
        } catch (error) {
            console.error("Error fetching all events:", error)
            return []
        }
    }, [currentEventId])

    useEffect(() => {
        if (hasFetched) return

        const fetchRelatedEvents = async () => {
            setLoading(true)

            try {
                let events: RelatedEvent[] = []

                if (categoryStrings.length > 0) {
                    const eventsMap = new Map<string, RelatedEvent>()

                    const fetchPromises = categoryStrings.map(async (categoryName) => {
                        try {
                            const data = await apiFetch<{ events?: RelatedEvent[]; data?: RelatedEvent[] }>(
                                `/api/events?category=${encodeURIComponent(categoryName)}&limit=24&sort=ranked&excludePast=true`,
                                { auth: false }
                            )

                            let categoryEvents: RelatedEvent[] = []
                            if (data?.events && Array.isArray(data.events)) {
                                categoryEvents = data.events
                            } else if (data?.data && Array.isArray(data.data)) {
                                categoryEvents = data.data
                            } else if (Array.isArray(data)) {
                                categoryEvents = data
                            }

                            return categoryEvents
                        } catch (error) {
                            console.error(`Error fetching events for category ${categoryName}:`, error)
                            return []
                        }
                    })

                    const allEventsArrays = await Promise.all(fetchPromises)

                    for (const eventArray of allEventsArrays) {
                        for (const event of eventArray) {
                            const eventId = event.id || event._id
                            if (!eventId) continue
                            if (eventId !== currentEventId && !eventsMap.has(eventId)) {
                                eventsMap.set(eventId, event)
                            }
                        }
                    }

                    events = sortRelatedByPlanTier(Array.from(eventsMap.values()))
                }

                if (events.length === 0) {
                    console.log("No category-based events found, fetching all events...")
                    events = await fetchAllEvents()
                }

                setRelatedEvents(events)
                setHasFetched(true)

            } catch (error) {
                console.error("Error fetching related events:", error)
                try {
                    const allEvents = await fetchAllEvents()
                    setRelatedEvents(allEvents)
                    setHasFetched(true)
                } catch (fallbackError) {
                    console.error("Fallback also failed:", fallbackError)
                    setRelatedEvents([])
                    setHasFetched(true)
                }
            } finally {
                setLoading(false)
            }
        }

        fetchRelatedEvents()
    }, [currentEventId, categoryStrings, fetchAllEvents, hasFetched])

    useEffect(() => {
        setHasFetched(false)
        setRelatedEvents([])
        setLoading(true)
    }, [currentEventId])

    // NEW: Auto-rotate every 5 seconds
    useEffect(() => {
        if (relatedEvents.length <= 1) return
        intervalRef.current = setInterval(() => {
            setCurrentPage((prev) => (prev + 1) % relatedEvents.length)
        }, 5000)
        return () => {
            if (intervalRef.current) clearInterval(intervalRef.current)
        }
    
    }, [relatedEvents.length])

    if (loading) {
        return (
            <Card className="overflow-hidden rounded-sm border border-gray-300 bg-white shadow-sm">
                <CardHeader className="pb-2">
                    <CardTitle className="text-lg font-semibold">You May Also Like</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                    {[1, 2, 3].map((i) => (
                        <div key={i} className="animate-pulse">
                            <div className="flex gap-3">
                                <div className="h-16 w-16 bg-gray-200 rounded-md"></div>
                                <div className="flex-1 space-y-2">
                                    <div className="h-4 bg-gray-200 rounded w-3/4"></div>
                                    <div className="h-3 bg-gray-200 rounded w-1/2"></div>
                                    <div className="h-3 bg-gray-200 rounded w-1/3"></div>
                                </div>
                            </div>
                        </div>
                    ))}
                </CardContent>
            </Card>
        )
    }

    if (relatedEvents.length === 0) {
        return null
    }

    let titleText = "You May Also Like"

    if (categoryStrings.length === 1) {
        titleText = `More ${categoryStrings[0]} Events`
    } else if (categoryStrings.length === 2) {
        titleText = `More ${categoryStrings[0]} & ${categoryStrings[1]} Events`
    } else if (categoryStrings.length > 2) {
        titleText = `Related Events (${categoryStrings.length} categories)`
    }

    const viewAllUrl = categoryStrings.length > 0
        ? `/event?${categoryStrings.map(c => `category=${encodeURIComponent(c)}`).join('&')}`
        : "/event"

    // // NEW: Get current 4 events to display
    // const visibleEvents = relatedEvents.slice(currentPage * 4, currentPage * 4 + 4)
    const visibleEvents = Array.from({ length: Math.min(4, relatedEvents.length) }, (_, i) =>
  relatedEvents[(currentPage + i) % relatedEvents.length]
)

    return (
        <Card className="overflow-hidden rounded-sm border border-gray-300 bg-white shadow-sm">
            <CardHeader className="pb-2">
                <CardTitle className="text-lg font-semibold flex items-center justify-between">
                    <span className="line-clamp-1">{titleText}</span>
                    <Link
                        href={viewAllUrl}
                        className="text-xs font-normal text-[#0f5a8d] hover:text-[#FF131C] transition-colors whitespace-nowrap ml-2"
                    >
                        View All
                    </Link>
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 pt-0">
                {visibleEvents.map((event) => {
                    const eventId = event.id || event._id
                    if (!eventId) return null
                    const city = relatedEventCity(event)

                    return (
                        <Link
                            key={eventId}
                            href={eventPublicPath({ id: eventId, slug: event.slug })}
                            className="group block"
                        >
                            <div className="flex gap-3 p-2 rounded-lg transition-all duration-200 hover:bg-gray-50 hover:shadow-sm">
                                <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md bg-gray-100">
                                    <Image
                                        src={
                                            event.image ||
                                            event.thumbnail ||
                                            (event as any).thumbnailImage ||
                                            "/logo/default-user.png"
                                        }
                                        alt={event.title}
                                        fill
                                        sizes="64px"
                                        className="object-cover group-hover:scale-105 transition-transform duration-200"
                                    />
                                </div>
                                <div className="min-w-0 flex-1">
                                    <p className="line-clamp-2 text-sm font-medium text-gray-900 group-hover:text-[#FF131C] transition-colors">
                                        {event.title}
                                    </p>
                                    {city && (
                                        <div className="mt-1 flex items-center gap-1 text-xs text-gray-500">
                                            <MapPin className="h-3 w-3 flex-shrink-0" />
                                            <span className="truncate">{city}</span>
                                        </div>
                                    )}
                                    {event.startDate && (
                                        <div className="mt-0.5 text-xs text-gray-400">
                                            {new Date(event.startDate).toLocaleDateString('en-US', {
                                                month: 'short',
                                                day: 'numeric'
                                            })}
                                            {event.endDate && event.endDate !== event.startDate &&
                                                ` - ${new Date(event.endDate).toLocaleDateString('en-US', {
                                                    month: 'short',
                                                    day: 'numeric'
                                                })}`
                                            }
                                        </div>
                                    )}
                                </div>
                            </div>
                        </Link>
                    )
                })}
            </CardContent>
        </Card>
    )
}
