"use client"

import { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Share2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { eventPublicPath } from "@/lib/event-path"

interface ShareButtonProps {
  id: string
  slug?: string | null
  title: string
  type: "event" | "blog" | "venue"
  children?: ReactNode
  className?: string
}

export function ShareButton({
  id,
  slug,
  title,
  type,
  children,
  className = "",
}: ShareButtonProps) {
  const { toast } = useToast()

  const handleShare = async (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()

    const sharePath = type === "event" ? eventPublicPath({ id, slug }) : `/${type}/${id}`
    const shareUrl = `${window.location.origin}${sharePath}`

    if (navigator.share) {
      try {
        await navigator.share({
          title,
          text: `Check out this ${type}!`,
          url: shareUrl,
        })
      } catch (err) {
        console.error("Error sharing:", err)
      }
    } else {
      try {
        await navigator.clipboard.writeText(shareUrl)
        toast({
          title: "Link copied!",
          description: `${type.charAt(0).toUpperCase() + type.slice(1)} link copied to clipboard`,
        })
      } catch (err) {
        toast({
          title: "Error",
          description: "Failed to copy link",
          variant: "destructive",
        })
      }
    }
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={handleShare}
      className={`hover:bg-gray-100 ${className}`}
    >
      {children ?? <Share2 className="w-4 h-4" />}
    </Button>
  )
}
