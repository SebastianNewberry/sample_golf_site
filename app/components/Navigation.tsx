"use client";

import React, { useCallback, useEffect, useState, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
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
    desc: "A time-tested program designed for new golfers and experienced golfers to learn the game and build confidence. Includes personalized instruction on fundamentals and course navigation.",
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

export default function Navigation() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // "docked": natural in-flow full-height bar at top (scrolls off-screen naturally without shrinking)
  // "floating-hidden": fixed compact bar tucked off-screen above viewport
  // "floating-visible": fixed compact bar revealed on scroll-up (regains full height 1:1 over top 28px)
  const [navMode, setNavMode] = useState<
    "docked" | "floating-hidden" | "floating-visible"
  >("docked");
  const [canAnimateTransform, setCanAnimateTransform] = useState(false);
  const navModeRef = useRef(navMode);
  navModeRef.current = navMode;
  const navRef = useRef<HTMLElement>(null);
  const lastScrollYRef = useRef(0);
  const prevCartTriggerRef = useRef<number | null>(null);
  const { cartAnimationTrigger } = useCart();
  const [desktopMenu, setDesktopMenu] = useState<"junior" | "adult" | null>(
    null,
  );

  // Enable smooth slide transform on the frame after arming the floating bar off-screen
  useEffect(() => {
    if (navMode === "docked") {
      setCanAnimateTransform(false);
      return;
    }
    const rafId = requestAnimationFrame(() => {
      setCanAnimateTransform(true);
    });
    return () => cancelAnimationFrame(rafId);
  }, [navMode]);

  // Close mobile drawer whenever route changes
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // Reset / reveal navbar on route change or when mobile hamburger menu opens
  useEffect(() => {
    if (open) {
      if (navModeRef.current === "floating-hidden") {
        setNavMode("floating-visible");
      }
      return;
    }
    if (window.scrollY <= 1) {
      setNavMode("docked");
    }
  }, [pathname, open]);

  // Reveal compact navbar whenever an item is added to the cart (if scrolled down at all)
  useEffect(() => {
    if (prevCartTriggerRef.current === null) {
      prevCartTriggerRef.current = cartAnimationTrigger;
      return;
    }
    if (cartAnimationTrigger > prevCartTriggerRef.current) {
      const currentY = Math.max(0, window.scrollY);
      if (currentY > 16) {
        const nav = navRef.current;
        if (nav) {
          const isDesktop = window.innerWidth >= 1280;
          const shrink = isDesktop ? 28 : 0;
          nav.style.setProperty("--nav-desktop-h", `${88 - shrink}px`);
          nav.style.setProperty(
            "--nav-logo-h",
            `${48 - (shrink / 28) * 10}px`,
          );
          nav.style.setProperty("--nav-shadow", "1");
        }
        if (navModeRef.current !== "floating-visible") {
          navModeRef.current = "floating-visible";
          setNavMode("floating-visible");
        }
      }
    }
    prevCartTriggerRef.current = cartAnimationTrigger;
  }, [cartAnimationTrigger]);

  // Scroll behavior:
  // - Scrolling down from top: stays "docked" (full height, scrolls naturally off-screen — never shrinks)
  // - Past navbar height: silently arms "floating-hidden" off-screen at compact height
  // - Scrolling up: slides in "floating-visible" at compact height with shadow
  // - Reaching top while floating: shadow fades 1->0 (52..28px), height regains 60->88px 1:1 (28..0px), docks seamlessly at y=0
  useEffect(() => {
    const syncNavVars = (
      currentY: number,
      mode: "docked" | "floating-hidden" | "floating-visible",
    ) => {
      const nav = navRef.current;
      if (!nav) return;

      const isDesktop = window.innerWidth >= 1280;

      if (mode === "docked") {
        nav.style.setProperty("--nav-desktop-h", "88px");
        nav.style.setProperty("--nav-logo-h", "48px");
        nav.style.setProperty("--nav-shadow", "0");
        return;
      }

      // Floating mode: compact (60px) while mid-page; smoothly regains full 88px 1:1 over y=28..0
      const shrink = isDesktop ? Math.min(28, Math.max(0, currentY)) : 0;
      const desktopHeight = 88 - shrink;
      const logoHeight = 48 - (shrink / 28) * 10;

      const shadowStart = isDesktop ? 28 : 0;
      const shadowOpacity = Math.min(
        1,
        Math.max(0, (currentY - shadowStart) / 24),
      );

      nav.style.setProperty("--nav-desktop-h", `${desktopHeight}px`);
      nav.style.setProperty("--nav-logo-h", `${logoHeight}px`);
      nav.style.setProperty("--nav-shadow", shadowOpacity.toFixed(3));
    };

    const initialY = Math.max(0, window.scrollY);
    lastScrollYRef.current = initialY;
    syncNavVars(initialY, navModeRef.current);

    const handleScroll = () => {
      const currentY = Math.max(0, window.scrollY);
      const isDesktop = window.innerWidth >= 1280;
      const fullHeight = isDesktop ? 89 : 61;
      const armThreshold = fullHeight + 24;
      const mode = navModeRef.current;

      // Back at the very top: seamlessly dock back into natural full-height bar
      if (currentY <= 1) {
        if (mode !== "docked") {
          navModeRef.current = "docked";
          setNavMode("docked");
        }
        syncNavVars(0, "docked");
        lastScrollYRef.current = 0;
        return;
      }

      if (open) {
        syncNavVars(currentY, mode);
        lastScrollYRef.current = currentY;
        return;
      }

      // Ignore iOS bottom rubber-band bounce
      const atBottom =
        window.innerHeight + currentY >=
        document.documentElement.scrollHeight - 8;
      if (atBottom) {
        syncNavVars(currentY, mode);
        lastScrollYRef.current = currentY;
        return;
      }

      // While docked, never shrink — just wait until the full bar has scrolled completely off-screen
      if (mode === "docked") {
        if (currentY > armThreshold) {
          navModeRef.current = "floating-hidden";
          setNavMode("floating-hidden");
          syncNavVars(currentY, "floating-hidden");
        } else {
          syncNavVars(currentY, "docked");
        }
        lastScrollYRef.current = currentY;
        return;
      }

      // Already in floating mode: keep vars synced 1:1 with scroll
      syncNavVars(currentY, mode);

      // Always keep visible once we're back within the top bar zone so it smoothly docks
      if (currentY <= fullHeight) {
        if (mode !== "floating-visible") {
          navModeRef.current = "floating-visible";
          setNavMode("floating-visible");
        }
        lastScrollYRef.current = currentY;
        return;
      }

      const delta = currentY - lastScrollYRef.current;
      if (Math.abs(delta) < 12) return;

      if (delta > 0 && mode !== "floating-hidden") {
        navModeRef.current = "floating-hidden";
        setNavMode("floating-hidden");
      } else if (delta < 0 && mode !== "floating-visible") {
        navModeRef.current = "floating-visible";
        setNavMode("floating-visible");
      }
      lastScrollYRef.current = currentY;
    };

    const handleResize = () => {
      syncNavVars(Math.max(0, window.scrollY), navModeRef.current);
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleResize, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleResize);
    };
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
    <div className="relative h-[61px] xl:h-[89px] shrink-0">
      <nav
        ref={navRef}
        style={{
          boxShadow:
            "0 4px 6px -1px rgb(0 0 0 / calc(0.1 * var(--nav-shadow, 0))), 0 2px 4px -2px rgb(0 0 0 / calc(0.1 * var(--nav-shadow, 0)))",
        }}
        className={`${
          navMode === "docked"
            ? "absolute top-0 inset-x-0 translate-y-0 bg-gray-200"
            : `fixed top-0 inset-x-0 bg-gray-200/95 backdrop-blur-sm ${
                canAnimateTransform
                  ? "transition-transform duration-200 ease-out"
                  : ""
              } ${
                navMode === "floating-hidden"
                  ? "-translate-y-full"
                  : "translate-y-0"
              }`
        } z-50 w-full border-b border-gray-300`}
      >
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
          {/* 60px on mobile; on desktop scrolls 1:1 from 88px (top) -> 60px (scrolled) */}
          <div className="flex h-[60px] shrink-0 items-center justify-between xl:h-[var(--nav-desktop-h,88px)]">
            {/* Logo */}
            <div className="flex w-full items-center justify-between gap-3 xl:w-auto">
              <Link
                href="/"
                onClick={handleLinkClick}
                className="group flex max-h-full shrink-0 items-center gap-2"
              >
                <Image
                  src={logo}
                  alt="Toski Golf Academy"
                  className="h-9 w-auto max-h-9 max-w-[138px] object-contain object-left sm:h-10 sm:max-h-10 sm:max-w-[155px] xl:h-[var(--nav-logo-h,48px)] xl:max-h-[var(--nav-logo-h,48px)] xl:max-w-[176px]"
                  sizes="(max-width: 639px) 138px, (max-width: 1279px) 155px, 176px"
                  priority
                />
              </Link>
            <div className="flex items-center gap-2 xl:hidden">
              <CartIcon disablePopup onNavigate={() => setOpen(false)} />
              <motion.button
                aria-label="Toggle menu"
                aria-expanded={open}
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
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDesktopMenu(null);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setDesktopMenu(null);
                }
              }}
            >
            {visibleJuniorProgramLinks.length > 0 && (
            <div className="relative flex">
              <Link
                href={juniorProgramsHref}
                aria-expanded={desktopMenu === "junior"}
                onMouseEnter={() => openDesktopMenu("junior")}
                onFocus={() => setDesktopMenu("junior")}
                onClick={handleDesktopLinkClick}
                className={`relative z-40 inline-flex items-center gap-1 rounded-md px-4 py-2 text-sm font-bold cursor-pointer ${
                  isJuniorProgramsActive ? "text-orange-600" : "text-gray-800"
                } ${desktopMenu === "junior" ? "bg-gray-300" : "hover:bg-gray-300"}`}
              >
                JUNIOR PROGRAMS <ChevronDown size={16} />
              </Link>
              <AnimatePresence>
                {desktopMenu === "junior" && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1, transition: { duration: 0.2 } }}
                    exit={{
                      opacity: 0,
                      pointerEvents: "none",
                      transition: menuExitTransition,
                    }}
                    onMouseEnter={() => openDesktopMenu("junior")}
                    className="absolute top-full left-0 z-20 w-[800px] pt-2"
                  >
                    <motion.div
                      initial={{ y: -6 }}
                      animate={{ y: 0, transition: { duration: 0.2 } }}
                      exit={{ y: -6, transition: menuExitTransition }}
                      className="rounded-xl bg-gray-200 p-4 shadow-lg ring ring-gray-300"
                    >
                    <div className="flex flex-col gap-5">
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
                            sizes="380px"
                            className="w-full h-[220px] object-cover rounded-md shadow-sm"
                          />
                          <div className="grid grid-cols-2 gap-3 pt-1">
                            <div className="space-y-2">
                              <div className="relative h-[120px] w-full rounded-md bg-white shadow-sm overflow-hidden">
                                <Image
                                  src={pgaMember}
                                  alt="PGA Member"
                                  fill
                                  sizes="180px"
                                  className="object-contain p-1"
                                />
                              </div>
                              <p className="text-xs text-gray-600 text-center font-semibold">
                                PGA Member
                              </p>
                            </div>
                            <div className="space-y-2">
                              <div className="relative h-[120px] w-full rounded-md bg-white shadow-sm overflow-hidden">
                                <Image
                                  src={usKidsGolfCertified}
                                  alt="US Kids Golf Certified"
                                  fill
                                  sizes="180px"
                                  className="object-contain p-1"
                                />
                              </div>
                              <p className="text-xs text-gray-600 text-center font-semibold">
                                U.S. Kids Golf Certified
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                    </motion.div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            )}

            {visibleAdultPrograms.length > 0 && (
            <div className="relative flex">
              <Link
                href={adultProgramsHref}
                aria-expanded={desktopMenu === "adult"}
                onMouseEnter={() => openDesktopMenu("adult")}
                onFocus={() => setDesktopMenu("adult")}
                onClick={handleDesktopLinkClick}
                className={`relative z-40 inline-flex items-center gap-1 rounded-md px-4 py-2 text-sm font-bold cursor-pointer ${
                  isAdultProgramsActive ? "text-orange-600" : "text-gray-800"
                } ${desktopMenu === "adult" ? "bg-gray-300" : "hover:bg-gray-300"}`}
              >
                ADULT PROGRAMS <ChevronDown size={16} />
              </Link>
              <AnimatePresence>
                {desktopMenu === "adult" && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1, transition: { duration: 0.2 } }}
                    exit={{
                      opacity: 0,
                      pointerEvents: "none",
                      transition: menuExitTransition,
                    }}
                    onMouseEnter={() => openDesktopMenu("adult")}
                    className="absolute top-full left-0 z-30 w-[520px] pt-2"
                  >
                    <motion.div
                      initial={{ y: -6 }}
                      animate={{ y: 0, transition: { duration: 0.2 } }}
                      exit={{ y: -6, transition: menuExitTransition }}
                      className="rounded-xl bg-gray-200 p-4 shadow-lg ring ring-gray-300"
                    >
                    <ul className="grid grid-cols-2 gap-2">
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
                    </ul>
                    </motion.div>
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
                  className={`hover:bg-gray-300 flex cursor-pointer list-none items-center justify-between rounded-md px-0 py-2 text-sm font-bold select-none ${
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
                          sizes="(max-width: 1279px) 92vw, 380px"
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
                          <div className="relative w-full h-48 rounded-lg bg-white overflow-hidden">
                            <Image
                              src={pgaMember}
                              alt="PGA Member"
                              fill
                              sizes="(max-width: 1279px) 44vw, 180px"
                              className="object-contain p-2"
                            />
                          </div>
                          <p className="text-xs text-gray-600 text-center font-semibold">
                            PGA Member
                          </p>
                        </div>
                        <div className="space-y-1">
                          <div className="relative w-full h-48 rounded-lg bg-white overflow-hidden">
                            <Image
                              src={usKidsGolfCertified}
                              alt="US Kids Golf Certified"
                              fill
                              sizes="(max-width: 1279px) 44vw, 180px"
                              className="object-contain p-2"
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
                  className={`hover:bg-gray-300 flex cursor-pointer list-none items-center justify-between rounded-md px-0 py-2 text-sm font-bold select-none ${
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
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1">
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
    </div>
  );
}
