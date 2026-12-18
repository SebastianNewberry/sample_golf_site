import Link from "next/link";
import Image from "next/image";
import { ArrowLeft, Calendar } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import logo from "@/public/logo.webp";

export default function NotFound() {
  return (
    <div className="min-h-[calc(100svh-5.5rem)] flex flex-col items-center justify-center px-4 py-12 sm:py-16 bg-gradient-to-b from-green-50/60 via-white to-gray-50 relative overflow-hidden">
      {/* Subtle Background Image */}
      <div className="absolute inset-0 opacity-[0.06] pointer-events-none">
        <Image
          src="/hero.webp"
          alt=""
          fill
          sizes="100vw"
          className="object-cover"
          priority
        />
      </div>

      {/* Centered Card */}
      <Card className="relative z-10 w-full max-w-md overflow-hidden bg-white/95 backdrop-blur-sm border border-gray-200/80 shadow-lg rounded-2xl">
        <div className="p-6 sm:p-8 text-center">
          <div className="flex justify-center mb-5">
            <Image
              src={logo}
              alt="Toski Golf Academy"
              className="h-10 sm:h-11 w-auto object-contain"
              priority
            />
          </div>

          <p className="text-5xl sm:text-6xl font-extrabold tracking-tight text-[hsl(var(--golf-green))] leading-none mb-2">
            404
          </p>

          <h1 className="text-xl sm:text-2xl font-bold text-gray-900 mb-3">
            Oops! Page Not Found
          </h1>

          <p className="text-sm sm:text-base text-gray-600 leading-relaxed mb-5">
            Looks like you&apos;ve hit a ball out of bounds. The page
            you&apos;re looking for doesn&apos;t exist or has been moved.
          </p>

          <blockquote className="text-xs sm:text-sm text-gray-500 italic border-t border-gray-100 pt-4 mb-6">
            &ldquo;Every golfer has a bad day, but every bad day ends. Let&apos;s
            get you back on course.&rdquo;
          </blockquote>

          <div className="flex flex-col sm:flex-row gap-2.5 justify-center items-center">
            <Button
              asChild
              size="sm"
              className="w-full sm:w-auto h-10 rounded-lg px-5 text-sm font-semibold bg-green-600 hover:bg-green-700 text-white shadow-sm"
            >
              <Link href="/">
                <ArrowLeft className="w-4 h-4 mr-1.5" />
                Return to Home
              </Link>
            </Button>
            <Button
              asChild
              variant="outline"
              size="sm"
              className="w-full sm:w-auto h-10 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50 hover:text-gray-900"
            >
              <Link href="/calendar">
                <Calendar className="w-4 h-4 mr-1.5" />
                View Schedule
              </Link>
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
