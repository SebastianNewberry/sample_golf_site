"use client";

import React, { useCallback, useEffect, useState, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ChevronDown, Menu, X, ChevronRight } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import logo from "@/public/logo.webp";
import aboutOurJuniorPrograms from "@/public/junior_programs.webp";
import pgaMember from "@/public/adult_private_instruction.webp";
import usKidsGolfCertified from "@/public/us_kids_golf.webp";
import { CartIcon } from "./cart/CartIcon";
import { useCart } from "./cart/CartContext";
import { useNavHoverMenu } from "@/lib/use-nav-hover-menu";
import { useProgramVisibility } from "@/app/components/ProgramVisibilityContext";

const adultPrograms = [
  {
    title: "Get Golf Ready (Level I)",
    desc: "Learn the fundamentals of golf including pitching, chipping, putting, and full swing. A PGA National program for beginners to build confidence and learn proper course etiquette.",
    href: "/adult-programs/get-golf-ready-level-1",
  },
  {
    title: "Get Golf Ready (Level II)",
    desc: "Build on Level I skills with personalized instruction and comprehensive video analysis. Includes on-course coaching to take your game to the next level.",
    href: "/adult-programs/get-golf-ready-level-2",
  },
  {
    title: "Adult Short Game Series",
    desc: "Focus exclusively on developing your short game technique for improved scoring within 100 yards of the hole. Includes wedge fitting by a certified Titleist Club Fitter.",
    href: "/adult-programs/short-game",
  },
  {
    title: "Golf For Women Program",
    desc: "A time-tested program designed for new golfers and experienced players to learn the game and build confidence. Includes personalized instruction on fundamentals and course navigation.",
    href: "/adult-programs/women",
  },
  {
    title: "Adult Private Golf Instruction",
    desc: "Receive individual instruction with high-speed video analysis and personalized improvement plans. Identify your goals and learn specific drills to enhance your skills.",
    href: "/adult-programs/private",
  },
  {
    title: "Adult Open Practice",
    desc: "Flexible practice sessions available throughout the season. Perfect for refining your skills in a supportive environment with access to practice facilities.",
    href: "/adult-programs/open-practice",
  },
];

const juniorPrograms = [
  {
    type: "section",
    title: "About Our Junior Programs",
    desc: "Our junior programs are designed to benefit boys and girls of all athletic abilities, levels of golf experience and competitive desire.",
    fullDesc:
      "Whether your child has collegiate scholarship aspirations, interest in playing high school golf or simply want to learn how to play, they will be warmly welcomed in our Academy. Your child will learn all about the elements that influence their performance on the golf course. It is our belief that juniors will perform better when they learn how to manage their physical, mental and emotional state and become independent players on the golf course.",
  },
  {
    type: "separator",
  },
  {
    type: "section",
    title: "PGA & U.S. Kids Golf Certified",
    desc: "Our mission is to share our passion for the great game of golf with juniors in our area. Our promise is to support, encourage and respect each and every one of our students and inspire them to identify and reach their full potential in golf.",
    fullDesc:
      "Our junior programs are described on this website and we encourage you to contact our professional staff with any questions about our academy, our schedules, or how to choose the right program for your child. We look forward to seeing your junior golfer in one of our programs this season.",
  },
  {
    type: "separator",
  },
  {
    title: "Junior Beginner Series",
    desc: "Designed for new junior golfers ages 7-17. This entry-level program covers the core fundamentals of the game over 6 one-hour sessions. Students will learn proper grip, stance, swing mechanics, and course etiquette, culminating in valuable on-course experience.",
    href: "/junior-programs/beginner-series",
  },
  {
    title: "Junior Developmental Series",
    desc: "Tailored for intermediate players ages 9-17 with prior experience. This advanced curriculum focuses on competitive skill building using in-depth video analysis, individualized improvement plans, and comprehensive on-course coaching to lower scores.",
    href: "/junior-programs/developmental-series",
  },
  {
    title: "Junior Private Golf Instruction",
    desc: "Receive highly personalized individual instruction from a certified PGA Professional. Whether you're a beginner or an elite junior competitor, custom private lessons and dedicated on-course coaching will help you reach your full potential.",
    href: "/junior-programs/private-instruction",
  },
];

const tapProps = {
  whileTap: { scale: 0.98 },
  transition: {
    type: "spring" as const,
    stiffness: 500,
    damping: 30,
    mass: 0.6,
  },
};

export default function Navigation() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [mobileNavHidden, setMobileNavHidden] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const lastScrollYRef = useRef(0);
  const prevCartTriggerRef = useRef<number | null>(null);
  const { cartAnimationTrigger } = useCart();
  const [desktopMenu, setDesktopMenu] = useState<"junior" | "adult" | null>(
    null,
  );

  // Reveal mobile navbar on route change or when hamburger menu opens
  useEffect(() => {
    setMobileNavHidden(false);
  }, [pathname, open]);

  // Reveal mobile navbar whenever an item is added to the cart
  useEffect(() => {
    if (prevCartTriggerRef.current === null) {
      prevCartTriggerRef.current = cartAnimationTrigger;
      return;
    }
    if (cartAnimationTrigger > prevCartTriggerRef.current) {
      setMobileNavHidden(false);
    }
    prevCartTriggerRef.current = cartAnimationTrigger;
  }, [cartAnimationTrigger]);

  // Smart mobile sticky navbar: hide on scroll down, reveal on scroll up
  useEffect(() => {
    lastScrollYRef.current = window.scrollY;
    setIsScrolled(window.scrollY > 8);

    const handleScroll = () => {
      const currentY = Math.max(0, window.scrollY);
      setIsScrolled(currentY > 8);

      if (open || currentY <= 16) {
        setMobileNavHidden(false);
        lastScrollYRef.current = currentY;
        return;
      }

      // Ignore iOS bottom rubber-band bounce
      const atBottom =
        window.innerHeight + currentY >=
        document.documentElement.scrollHeight - 8;
      if (atBottom) {
        lastScrollYRef.current = currentY;
        return;
      }

      const delta = currentY - lastScrollYRef.current;
      if (Math.abs(delta) < 12) return;

      if (delta > 0 && currentY > 72) {
        setMobileNavHidden(true);
      } else if (delta < 0) {
        setMobileNavHidden(false);
      }
      lastScrollYRef.current = currentY;
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [open]);
  const { isHrefActive, firstActiveHref } = useProgramVisibility();
  const visibleAdultPrograms = adultPrograms.filter((program) =>
    isHrefActive(program.href),
  );
  const visibleJuniorProgramLinks = juniorPrograms.filter(
    (program) =>
      program.type !== "separator" &&
      program.type !== "section" &&
      Boolean(program.href) &&
      isHrefActive(program.href ?? ""),
  );
  const adultProgramsHref =
    firstActiveHref("adult") ?? "/adult-programs/get-golf-ready-level-1";
  const juniorProgramsHref =
    firstActiveHref("junior") ?? "/junior-programs/beginner-series";

  const closeDesktopMenus = useCallback(() => {
    setDesktopMenu(null);
  }, []);

  const { isHoverOpenAllowed, resetHoverOnLeave } = useNavHoverMenu({
    onScroll: closeDesktopMenus,
  });

  // Refs for details elements
  const juniorDetailsRef = useRef<HTMLDetailsElement>(null);
  const adultDetailsRef = useRef<HTMLDetailsElement>(null);

  // Function to close all dropdowns
  const closeAllDropdowns = () => {
    if (juniorDetailsRef.current) juniorDetailsRef.current.open = false;
    if (adultDetailsRef.current) adultDetailsRef.current.open = false;
  };

  // Function to close menu and dropdowns when clicking a link
  const handleLinkClick = () => {
    closeAllDropdowns();
    setOpen(false);
  };

  const isAdultProgramsActive = pathname?.startsWith("/adult-programs");
  const isJuniorProgramsActive = pathname?.startsWith("/junior-programs");

  // Function to close desktop dropdowns when a link is clicked
  const handleDesktopLinkClick = () => {
    closeDesktopMenus();
  };

  const menuSwitchRef = useRef(false);

  const openDesktopMenu = (menu: "junior" | "adult") => {
    if (!isHoverOpenAllowed()) return;
    menuSwitchRef.current =
      desktopMenu !== null && desktopMenu !== menu;
    setDesktopMenu(menu);
  };

  const handleProgramsMenuLeave = () => {
    resetHoverOnLeave();
    menuSwitchRef.current = false;
    setDesktopMenu(null);
  };

  const isMenuSwitchExit = menuSwitchRef.current;
  const menuExitTransition = isMenuSwitchExit
    ? { duration: 0 }
    : { duration: 0.35 };
  const isContactActive = pathname === "/contact";
  const isHomeActive = pathname === "/";
  const isCalendarActive = pathname === "/calendar";
  const isGiftCardsActive = pathname === "/gift-cards";

  return (
    <nav
      className={`sticky top-0 z-50 w-full border-b border-gray-300 bg-gray-200/95 backdrop-blur-sm py-1.5 transition-transform duration-200 ease-out xl:relative xl:translate-y-0 xl:bg-gray-200 xl:py-3 ${
        mobileNavHidden ? "-translate-y-full" : "translate-y-0"
      } ${isScrolled ? "shadow-md xl:shadow-none" : ""}`}
    >
      <div className="container mx-auto px-4 sm:px-6 lg:px-8">
        {/* Compact height on mobile, standard height on desktop */}
        <div className="flex h-12 min-h-12 shrink-0 items-center justify-between xl:h-16 xl:min-h-16">
          {/* Logo */}
          <div className="flex w-full items-center justify-between gap-3 xl:w-auto">
            <Link
              href="/"
              className="group flex max-h-full shrink-0 items-center gap-2"
            >
              <Image
                src={logo}
                alt="Toski Golf Academy"
                className="h-9 w-auto max-h-9 max-w-[138px] object-contain object-left sm:h-10 sm:max-h-10 sm:max-w-[155px] xl:h-12 xl:max-h-12 xl:max-w-[176px]"
                sizes="(max-width: 639px) 138px, (max-width: 1279px) 155px, 176px"
                priority
              />
            </Link>
            <div className="flex items-center gap-2 xl:hidden">
              <CartIcon disablePopup onNavigate={() => setOpen(false)} />
              <motion.button
                aria-label="Toggle menu"
                type="button"
                className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md border hover:bg-gray-300"
                onClick={() => setOpen((s) => !s)}
                whileTap={{ scale: 0.92 }}
              >
                {open ? <X size={18} /> : <Menu size={18} />}
              </motion.button>
            </div>
          </div>

          {/* Desktop Navigation */}
          <div className="hidden items-center gap-2 xl:flex">
            <Link
              href="/"
              onClick={handleDesktopLinkClick}
              className={`hover:bg-gray-300 rounded-md px-4 py-2 text-sm font-bold ${
                isHomeActive ? "text-orange-600" : "text-gray-800"
              }`}
            >
              HOME
            </Link>

            {/* Programs dropdowns share one hover zone so moving between them does not flicker */}
            {(visibleJuniorProgramLinks.length > 0 ||
              visibleAdultPrograms.length > 0) && (
            <div
              className="flex items-center gap-2"
              onMouseLeave={handleProgramsMenuLeave}
            >
            {visibleJuniorProgramLinks.length > 0 && (
            <div className="relative">
              <Link
                href={juniorProgramsHref}
                onMouseEnter={() => openDesktopMenu("junior")}
                onClick={handleDesktopLinkClick}
                className={`inline-flex items-center gap-1 rounded-md px-4 py-2 text-sm font-bold cursor-pointer ${
                  isJuniorProgramsActive ? "text-orange-600" : "text-gray-800"
                } ${desktopMenu === "junior" ? "bg-gray-300" : "hover:bg-gray-300"}`}
              >
                JUNIOR PROGRAMS <ChevronDown size={16} />
              </Link>
              <AnimatePresence>
                {desktopMenu === "junior" && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0, transition: { duration: 0.35 } }}
                    exit={{
                      opacity: 0,
                      y: -6,
                      ...(isMenuSwitchExit ? { pointerEvents: "none" as const } : {}),
                      transition: menuExitTransition,
                    }}
                    onMouseEnter={() => openDesktopMenu("junior")}
                    className="absolute top-full left-0 z-20 w-[800px] pt-2"
                  >
                    <div className="rounded-xl bg-gray-200 p-4 shadow-lg ring ring-gray-300">
                    <motion.div
                      initial={{ pointerEvents: "none" }}
                      animate={{ pointerEvents: "auto", transition: { delay: 0.35 } }}
                      exit={
                        isMenuSwitchExit
                          ? { pointerEvents: "none", transition: { duration: 0 } }
                          : undefined
                      }
                      className="flex flex-col gap-5"
                    >
                      {/* Top Row - Program Links */}
                      <div className="grid grid-cols-3 gap-4">
                        {visibleJuniorProgramLinks
                          .map((program) => (
                            <Link
                              key={program.title}
                              href={program.href || ""}
                              onClick={handleDesktopLinkClick}
                              className={`hover:bg-gray-300 flex flex-col justify-start rounded-md p-3 transition-colors ${
                                pathname === program.href ? "bg-gray-300" : ""
                              }`}
                            >
                              <p
                                className={`text-sm font-bold ${
                                  pathname === program.href
                                    ? "text-orange-600"
                                    : "text-gray-800"
                                }`}
                              >
                                {program.title}
                              </p>
                              <p className="text-xs text-gray-600">
                                {program.desc}
                              </p>
                            </Link>
                          ))}
                      </div>

                      {/* Separator */}
                      <div className="h-px w-full bg-gray-300" />

                      {/* Bottom Row - Introduction sections */}
                      <div className="flex gap-6">
                        {/* Text Content */}
                        <div className="flex-1 space-y-3 flex flex-col justify-center">
                          <p className="text-base font-bold text-gray-800">
                            About Our Junior Programs
                          </p>
                          <p className="text-xs text-gray-600 leading-relaxed">
                            Our junior programs are designed to benefit boys and
                            girls of all athletic abilities, levels of golf
                            experience and competitive desire.
                          </p>
                          <p className="text-xs text-gray-600 leading-relaxed">
                            Our programs focus on practice and on-course
                            coaching sessions that provide juniors with a unique
                            opportunity to develop technical and playing skills,
                            learn how to practice them and then understand how
                            to integrate them into their game. Our approach
                            focuses on consistent, high quality standards from
                            all of our coaches, who are all extensively trained
                            by Paul Toski in junior-specific instruction,
                            technique and strategies.
                          </p>
                          <p className="text-xs text-gray-600 leading-relaxed">
                            Our mission is to share our passion for the great
                            game of golf with juniors in our area. Our promise
                            is to support, encourage and respect each and every
                            one of our students and inspire them to identify and
                            reach their full potential in golf.
                          </p>
                          <p className="text-xs text-gray-600 leading-relaxed">
                            Our junior programs are described on this website
                            and we encourage you to contact our professional
                            staff with any questions about our academy, our
                            schedules, or how to choose the right program for
                            your child. We look forward to seeing your junior
                            golfer in one of our programs this season.
                          </p>
                        </div>

                        {/* Images Content */}
                        <div className="flex-1 space-y-3">
                          <Image
                            src={aboutOurJuniorPrograms}
                            alt="Junior Programs"
                            className="w-full h-[220px] object-cover rounded-md shadow-sm"
                          />
                          <div className="grid grid-cols-2 gap-3 pt-1">
                            <div className="space-y-2">
                              <div className="relative h-[120px] w-full">
                                <Image
                                  src={pgaMember}
                                  alt="PGA Member"
                                  fill
                                  className="object-cover rounded-md shadow-sm"
                                />
                              </div>
                              <p className="text-[10px] text-gray-600 text-center font-semibold uppercase tracking-wider">
                                PGA Member
                              </p>
                            </div>
                            <div className="space-y-2">
                              <div className="relative h-[120px] w-full">
                                <Image
                                  src={usKidsGolfCertified}
                                  alt="US Kids Golf Certified"
                                  fill
                                  className="object-cover rounded-md shadow-sm"
                                />
                              </div>
                              <p className="text-[10px] text-gray-600 text-center font-semibold uppercase tracking-wider">
                                U.S. Kids Golf Certified
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            )}

            {visibleAdultPrograms.length > 0 && (
            <div className="relative">
              <Link
                href={adultProgramsHref}
                onMouseEnter={() => openDesktopMenu("adult")}
                onClick={handleDesktopLinkClick}
                className={`inline-flex items-center gap-1 rounded-md px-4 py-2 text-sm font-bold cursor-pointer ${
                  isAdultProgramsActive ? "text-orange-600" : "text-gray-800"
                } ${desktopMenu === "adult" ? "bg-gray-300" : "hover:bg-gray-300"}`}
              >
                ADULT PROGRAMS <ChevronDown size={16} />
              </Link>
              <AnimatePresence>
                {desktopMenu === "adult" && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0, transition: { duration: 0.35 } }}
                    exit={{
                      opacity: 0,
                      y: -6,
                      ...(isMenuSwitchExit ? { pointerEvents: "none" as const } : {}),
                      transition: menuExitTransition,
                    }}
                    onMouseEnter={() => openDesktopMenu("adult")}
                    className="absolute top-full left-0 z-30 w-[520px] pt-2"
                  >
                    <div className="rounded-xl bg-gray-200 p-4 shadow-lg ring ring-gray-300">
                    <motion.ul
                      initial={{ pointerEvents: "none" }}
                      animate={{ pointerEvents: "auto", transition: { delay: 0.35 } }}
                      exit={
                        isMenuSwitchExit
                          ? { pointerEvents: "none", transition: { duration: 0 } }
                          : undefined
                      }
                      className="grid grid-cols-2 gap-2"
                    >
                      {visibleAdultPrograms.map((program) => (
                        <li key={program.title}>
                          <Link
                            href={program.href || "/"}
                            onClick={handleDesktopLinkClick}
                            className={`hover:bg-gray-300 block rounded-md p-2 ${
                              pathname === program.href ? "bg-gray-300" : ""
                            }`}
                          >
                            <p
                              className={`text-sm font-bold ${
                                pathname === program.href
                                  ? "text-orange-600"
                                  : "text-gray-800"
                              }`}
                            >
                              {program.title}
                            </p>
                            <p className="text-xs text-gray-600">
                              {program.desc}
                            </p>
                          </Link>
                        </li>
                      ))}
                    </motion.ul>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            )}
            </div>
            )}

            <Link
              href="/contact"
              onClick={handleDesktopLinkClick}
              className={`hover:bg-gray-300 rounded-md px-4 py-2 text-sm font-bold ${
                isContactActive ? "text-orange-600" : "text-gray-800"
              }`}
            >
              CONNECT WITH US
            </Link>

            <Link
              href="/calendar"
              onClick={handleDesktopLinkClick}
              className={`hover:bg-gray-300 rounded-md px-4 py-2 text-sm font-bold ${
                pathname === "/calendar" ? "text-orange-600" : "text-gray-800"
              }`}
            >
              CALENDAR
            </Link>

            <Link
              href="/gift-cards"
              onClick={handleDesktopLinkClick}
              className={`hover:bg-gray-300 rounded-md px-4 py-2 text-sm font-bold ${
                isGiftCardsActive ? "text-orange-600" : "text-gray-800"
              }`}
            >
              GIFT CARDS
            </Link>
          </div>

          {/* Contact Button & Cart */}
          <div className="hidden items-center gap-3 xl:flex">
            <CartIcon />
            <div className="hidden sm:flex flex-col items-start leading-tight">
              <span className="text-xs font-bold text-orange-600">
                Contact Us
              </span>
              <span className="text-sm font-bold text-gray-800">
                (248) 563-3561
              </span>
            </div>
          </div>
        </div>

        {/* Mobile Menu — exit is instant so link clicks don't fade the bar out */}
        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0 } }}
              className="max-h-[calc(100svh-4rem)] overflow-y-auto border-t border-gray-300 py-2 xl:hidden"
            >
              {visibleJuniorProgramLinks.length > 0 && (
              <details ref={juniorDetailsRef} className="group px-3">
                <summary
                  className={`hover:bg-gray-300 flex cursor-pointer list-none items-center justify-between rounded-md px-0 py-2 text-sm font-bold ${
                    isJuniorProgramsActive ? "text-orange-600" : "text-gray-800"
                  }`}
                >
                  <span>JUNIOR PROGRAMS</span>
                  <ChevronDown
                    size={16}
                    className="transition-transform duration-200 group-open:rotate-180"
                  />
                </summary>
                <div className="mt-2 rounded-lg p-2 bg-gray-200">
                  <div className="space-y-4">
                    {/* Program Links */}
                    <ul className="grid grid-cols-1 gap-1">
                      {visibleJuniorProgramLinks.map((program) => (
                          <li key={program.title}>
                            <Link
                              href={program.href || "/"}
                              onClick={handleLinkClick}
                              className={`hover:bg-gray-300 flex flex-col rounded-md px-2 py-2 text-sm ${
                                pathname === program.href ? "bg-gray-300" : ""
                              }`}
                            >
                              <div className="min-w-0">
                                <p
                                  className={`font-bold ${
                                    pathname === program.href
                                      ? "text-orange-600"
                                      : "text-gray-800"
                                  }`}
                                >
                                  {program.title}
                                </p>
                                <p className="text-xs text-gray-600">
                                  {program.desc}
                                </p>
                              </div>
                            </Link>
                          </li>
                        ))}
                    </ul>

                    {/* Separator */}
                    <div className="border-t border-gray-300" />

                    {/* About Our Junior Programs */}
                    <div className="space-y-2">
                      <p className="text-base font-bold text-gray-800">
                        About Our Junior Programs
                      </p>
                      <div className="relative w-full h-72">
                        <Image
                          src={aboutOurJuniorPrograms}
                          alt="Junior Programs"
                          fill
                          className="object-cover rounded-lg"
                        />
                      </div>
                      <p className="text-xs text-gray-600 leading-relaxed">
                        Our junior programs are designed to benefit boys and
                        girls of all athletic abilities, levels of golf
                        experience and competitive desire.
                      </p>
                      <p className="text-xs text-gray-600 leading-relaxed">
                        Our programs focus on practice and on-course coaching
                        sessions that provide juniors with a unique opportunity
                        to develop technical and playing skills, learn how to
                        practice them and then understand how to integrate them
                        into their game.
                      </p>
                      <div className="grid grid-cols-2 gap-2 pt-2">
                        <div className="space-y-1">
                          <div className="relative w-full h-48">
                            <Image
                              src={pgaMember}
                              alt="PGA Member"
                              fill
                              className="object-cover rounded-lg"
                            />
                          </div>
                          <p className="text-xs text-gray-600 text-center font-semibold">
                            PGA Member
                          </p>
                        </div>
                        <div className="space-y-1">
                          <div className="relative w-full h-48">
                            <Image
                              src={usKidsGolfCertified}
                              alt="US Kids Golf Certified"
                              fill
                              className="object-cover rounded-lg"
                            />
                          </div>
                          <p className="text-xs text-gray-600 text-center font-semibold">
                            U.S. Kids Golf Certified
                          </p>
                        </div>
                      </div>
                      <p className="text-xs text-gray-600 leading-relaxed pt-2">
                        Our mission is to share our passion for the great game
                        of golf with juniors in our area. Our promise is to
                        support, encourage and respect each and every one of our
                        students and inspire them to identify and reach their
                        full potential in golf.
                      </p>
                      <p className="text-xs text-gray-600 leading-relaxed">
                        Our junior programs are described on this website and we
                        encourage you to contact our professional staff with any
                        questions about our academy, our schedules or how to
                        choose the right program for your child. We look forward
                        to seeing your junior golfer in one of our programs this
                        season.
                      </p>
                    </div>
                  </div>
                </div>
              </details>
              )}

              {visibleAdultPrograms.length > 0 && (
              <details ref={adultDetailsRef} className="group px-3">
                <summary
                  className={`hover:bg-gray-300 flex cursor-pointer list-none items-center justify-between rounded-md px-0 py-2 text-sm font-bold ${
                    isAdultProgramsActive ? "text-orange-600" : "text-gray-800"
                  }`}
                >
                  <span>ADULT PROGRAMS</span>
                  <ChevronDown
                    size={16}
                    className="transition-transform duration-200 group-open:rotate-180"
                  />
                </summary>
                <div className="mt-2 rounded-lg p-2 bg-gray-200">
                  <ul className="grid grid-cols-2 gap-1">
                    {visibleAdultPrograms.map((program) => (
                      <li key={program.title}>
                        <Link
                          href={program.href || "/"}
                          onClick={handleLinkClick}
                          className={`hover:bg-gray-300 flex flex-col rounded-md px-2 py-2 text-sm ${
                            pathname === program.href ? "bg-gray-300" : ""
                          }`}
                        >
                          <div className="min-w-0">
                            <p
                              className={`font-bold ${
                                pathname === program.href
                                  ? "text-orange-600"
                                  : "text-gray-800"
                              }`}
                            >
                              {program.title}
                            </p>
                            <p className="text-xs text-gray-600">
                              {program.desc}
                            </p>
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              </details>
              )}

              <Link
                href="/"
                onClick={handleLinkClick}
                className={`hover:bg-gray-300 flex items-center justify-between rounded-md px-3 py-2 text-sm font-bold ${
                  isHomeActive ? "text-orange-600" : "text-gray-800"
                }`}
              >
                <span>HOME</span>
                <ChevronRight
                  size={16}
                  className="text-gray-600 ml-3 shrink-0"
                />
              </Link>

              <Link
                href="/contact"
                onClick={handleLinkClick}
                className={`hover:bg-gray-300 flex items-center justify-between rounded-md px-3 py-2 text-sm font-bold ${
                  isContactActive ? "text-orange-600" : "text-gray-800"
                }`}
              >
                <span>CONNECT WITH US</span>
                <ChevronRight
                  size={16}
                  className="text-gray-600 ml-3 shrink-0"
                />
              </Link>

              <Link
                href="/calendar"
                onClick={handleLinkClick}
                className={`hover:bg-gray-300 flex items-center justify-between rounded-md px-3 py-2 text-sm font-bold ${
                  isCalendarActive ? "text-orange-600" : "text-gray-800"
                }`}
              >
                <span>CALENDAR</span>
                <ChevronRight
                  size={16}
                  className="text-gray-600 ml-3 shrink-0"
                />
              </Link>

              <Link
                href="/gift-cards"
                onClick={handleLinkClick}
                className={`hover:bg-gray-300 flex items-center justify-between rounded-md px-3 py-2 text-sm font-bold ${
                  isGiftCardsActive ? "text-orange-600" : "text-gray-800"
                }`}
              >
                <span>GIFT CARDS</span>
                <ChevronRight
                  size={16}
                  className="text-gray-600 ml-3 shrink-0"
                />
              </Link>

              <div className="flex items-center gap-2 px-3 pt-2">
                <div className="flex flex-col items-start">
                  <span className="text-xs font-bold text-orange-600">
                    Contact Us
                  </span>
                  <span className="text-sm font-bold text-gray-800">
                    (248) 563-3561
                  </span>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </nav>
  );
}
