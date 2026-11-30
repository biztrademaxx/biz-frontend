"use client"

import { useEffect, useState } from "react"
import Image from "next/image"

const BIZTRADEFAIRS_WATERMARK_IMAGE = "/logo/biztradefairs_newFooter.png"

interface EventDetailsBannerProps {
  imageUrl?: string | null
  fallbackImageUrls?: string[]
  title: string
  className?: string
  aspectRatio?: "square" | "3/1"
}

export function EventDetailsBanner({
  imageUrl,
  fallbackImageUrls = [],
  title,
  className = "",
  aspectRatio = "square",
}: EventDetailsBannerProps) {
  const imageSources = Array.from(
    new Set(
      [imageUrl, ...fallbackImageUrls]
        .filter(
          (candidate): candidate is string =>
            typeof candidate === "string" &&
            candidate.trim() !== "" &&
            candidate.trim() !== "null" &&
            candidate.trim() !== "undefined",
        )
        .map((candidate) => candidate.trim()),
    ),
  )
  const imageSourcesKey = imageSources.join("|")
  const [sourceIndex, setSourceIndex] = useState(0)

  useEffect(() => {
    setSourceIndex(0)
  }, [imageSourcesKey])

  const src = imageSources[sourceIndex]
  if (!src) return null

  const aspectClass = aspectRatio === "square" ? "aspect-square" : "aspect-[3/1]"
  const isWatermark = src === BIZTRADEFAIRS_WATERMARK_IMAGE

  return (
    <div
      className={"relative overflow-hidden rounded-md border border-slate-100 " +
        (isWatermark ? "bg-[#002C71]" : "bg-slate-50") + " " + aspectClass + " " + className}
    >
      <Image
        src={src}
        alt={title + " banner"}
        fill
        className="object-contain p-1"
        sizes="(max-width: 767px) 100vw, 400px"
        onError={() => setSourceIndex((current) => Math.min(current + 1, imageSources.length - 1))}
      />
    </div>
  )
}