import Image from "next/image";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { PROGRAM_IMAGES } from "@/lib/program-images";

export default function Hero() {
  return (
    <section className="relative h-[600px] md:h-[700px] flex items-center justify-center overflow-hidden">
      {/* Hero Image Background */}
      <div className="absolute inset-0">
        <Image
          src={PROGRAM_IMAGES.heroImage}
          alt="Golf Course - Toski Golf Academy"
          fill
          className="object-cover"
          priority
          sizes="100vw"
        />
        {/* Dark overlay for text contrast */}
        <div className="absolute inset-0 bg-black/30" />
      </div>

      {/* Content */}
      <div className="relative z-10 text-center px-4 max-w-5xl mx-auto">
        <p className="mb-4 font-serif text-base font-light tracking-wide text-white italic md:text-lg">
          Welcome To
        </p>
        <h1 className="mb-4 text-4xl font-bold tracking-[0.15em] text-white uppercase drop-shadow-sm md:text-5xl lg:text-6xl">
          Toski Golf Academy
        </h1>
        <p className="font-serif text-base font-light tracking-wide text-white italic md:text-lg">
          - Troy, Michigan -
        </p>
        <div className="mt-8">
          <Button
            asChild
            className="tracking-wide uppercase rounded-full px-8 hover:bg-golf-orange/90"
          >
            <Link href="/contact">CONTACT US</Link>
          </Button>
        </div>
      </div>
    </section>
  );
}
