"use client"

import { useEffect, useState } from "react"
import Image from "next/image"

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
  const aspectClass = aspectRatio === "square" ? "aspect-square" : "aspect-[3/1]"
  const frameClass = "relative overflow-hidden rounded-md border border-slate-100 bg-slate-50 " + aspectClass + " " + className

  if (!src) {
    return (
      <div role="img" aria-label={title} className={frameClass + " flex items-center justify-center px-2 text-center text-xs font-medium text-slate-500"}>
        <span className="line-clamp-3 break-words">{title}</span>
      </div>
    )
  }

  return (
    <div className={frameClass}>
      <Image
        src={src}
        alt={title}
        fill
        className="object-contain p-1"
        sizes="(max-width: 767px) 100vw, 400px"
        onError={() => setSourceIndex((current) => Math.min(current + 1, imageSources.length))}
      />
    </div>
  )
}