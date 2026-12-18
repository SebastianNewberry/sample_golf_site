"use client";

import { useEffect } from "react";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react";
import { formatPhoneNumber, formatPhoneNumberInput, usPhoneNumberSchema } from "@/lib/utils";

// Zod schema for adult checkout form
const adultCheckoutSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required"),
  lastName: z.string().trim().min(1, "Last name is required"),
  email: z.string().trim().email("Invalid email address"),
  phoneNumber: usPhoneNumberSchema,
  additionalComments: z.string().optional(),
});

export type AdultFormData = z.infer<typeof adultCheckoutSchema>;

export interface PreviousJuniorParentData {
  primaryContactFirstName: string;
  primaryContactLastName: string;
  primaryContactEmail: string;
  primaryContactPhone: string;
}

export type AdultCopySource =
  | { sourceType: "adult"; data: AdultFormData }
  | { sourceType: "junior"; data: PreviousJuniorParentData };

interface CheckoutAdultFormProps {
  programId: string;
  programName: string;
  initialData: AdultFormData | null;
  onSubmit: (data: AdultFormData) => void;
  onBack: () => void;
  isLast: boolean;
  isFreeOrder?: boolean;
  isProcessing: boolean;
  primaryFormData?: AdultCopySource | null;
  storageKey: string;
  onGoToCart: () => void;
}

export function CheckoutAdultForm({
  programName,
  initialData,
  onSubmit,
  onBack,
  isLast,
  isFreeOrder = false,
  isProcessing,
  primaryFormData,
  storageKey,
  onGoToCart,
}: CheckoutAdultFormProps) {
  // Normalize initialData to ensure phoneNumber is properly formatted
  const normalizedInitialData = initialData
    ? {
        ...initialData,
        phoneNumber: initialData.phoneNumber
          ? formatPhoneNumber(initialData.phoneNumber)
          : "",
      }
    : null;

  const form = useForm<AdultFormData>({
    resolver: zodResolver(adultCheckoutSchema),
    defaultValues: normalizedInitialData || {
      firstName: "",
      lastName: "",
      email: "",
      phoneNumber: "",
      additionalComments: "",
    },
  });

  // Load draft from localStorage on mount
  useEffect(() => {
    if (storageKey) {
      try {
        const allDataString = localStorage.getItem("checkout_form_drafts");
        if (allDataString) {
          const allData = JSON.parse(allDataString);
          const draftData = allData[storageKey];
          if (draftData && typeof draftData === "object") {
            const draft = draftData as Partial<Record<keyof AdultFormData, unknown>>;
            if (typeof draft.firstName === "string") {
              form.setValue("firstName", draft.firstName);
            }
            if (typeof draft.lastName === "string") {
              form.setValue("lastName", draft.lastName);
            }
            if (typeof draft.email === "string") {
              form.setValue("email", draft.email);
            }
            if (typeof draft.phoneNumber === "string") {
              form.setValue("phoneNumber", formatPhoneNumber(draft.phoneNumber));
            }
            if (typeof draft.additionalComments === "string") {
              form.setValue("additionalComments", draft.additionalComments);
            }
          }
        }
      } catch (e) {
        console.error("Failed to load draft", e);
      }
    }
  }, [storageKey, form]);

  // Save changes to localStorage
  useEffect(() => {
    const subscription = form.watch((value) => {
      if (storageKey) {
        try {
          const allDataString = localStorage.getItem("checkout_form_drafts");
          const allData = allDataString ? JSON.parse(allDataString) : {};
          allData[storageKey] = { ...allData[storageKey], ...value };
          localStorage.setItem("checkout_form_drafts", JSON.stringify(allData));
        } catch (e) {
          console.error("Failed to save draft", e);
        }
      }
    });
    return () => subscription.unsubscribe();
  }, [form.watch, storageKey]);

  const handleSubmit = (data: AdultFormData) => {
    onSubmit({
      ...data,
      phoneNumber: data.phoneNumber.replace(/\D/g, ""),
    });
  };

  const handleCopyRegistration = () => {
    if (!primaryFormData) return;

    const opts = { shouldDirty: true, shouldValidate: true } as const;

    if (primaryFormData.sourceType === "junior") {
      const parent = primaryFormData.data;
      form.setValue("firstName", parent.primaryContactFirstName, opts);
      form.setValue("lastName", parent.primaryContactLastName, opts);
      form.setValue("email", parent.primaryContactEmail, opts);
      form.setValue(
        "phoneNumber",
        formatPhoneNumber(parent.primaryContactPhone),
        opts,
      );
      return;
    }

    const prevAdult = primaryFormData.data;
    form.setValue("firstName", prevAdult.firstName, opts);
    form.setValue("lastName", prevAdult.lastName, opts);
    form.setValue("email", prevAdult.email, opts);
    form.setValue(
      "phoneNumber",
      formatPhoneNumber(prevAdult.phoneNumber),
      opts,
    );
    form.setValue("additionalComments", prevAdult.additionalComments || "", opts);
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-4 sm:space-y-6">
        {/* Copy Registration Callout */}
        {primaryFormData && (
          <div className="bg-green-50 border border-green-200 rounded-lg p-3 sm:p-5 mb-4 sm:mb-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-4">
            <div>
              <h4 className="text-green-900 font-semibold mb-1 text-xs">
                {primaryFormData.sourceType === "junior"
                  ? "Reuse Parent/Guardian contact details?"
                  : "Repeat details from previous registration?"}
              </h4>
              <p className="text-xs text-green-700">
                {primaryFormData.sourceType === "junior"
                  ? "Copy the parent/guardian name, email, and phone from your previous junior registration."
                  : "Copy details from your previous registration (you can still edit any field)."}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCopyRegistration}
              className="bg-white text-green-700 border-green-300 enabled:hover:bg-green-50 enabled:hover:text-green-800 enabled:hover:border-green-400 whitespace-nowrap shrink-0"
            >
              {primaryFormData.sourceType === "junior"
                ? "Copy Contact Details"
                : "Copy Previous Details"}
            </Button>
          </div>
        )}

        {/* Personal Information Section */}
        <div className="space-y-3 sm:space-y-4">
          <h3 className="text-base sm:text-lg font-semibold text-gray-900">
            Personal Information
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <FormField
              control={form.control}
              name="firstName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>First Name *</FormLabel>
                  <FormControl>
                    <Input placeholder="John" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="lastName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Last Name *</FormLabel>
                  <FormControl>
                    <Input placeholder="Doe" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Email Address *</FormLabel>
                <FormControl>
                  <Input
                    type="email"
                    placeholder="john@example.com"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="phoneNumber"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Phone Number *</FormLabel>
                <FormControl>
                  <Input
                    type="tel"
                    placeholder="(555) 123-4567"
                    {...field}
                    onChange={(e) => {
                      const formatted = formatPhoneNumberInput(
                        e.target.value,
                        field.value,
                      );
                      field.onChange(formatted);
                    }}
                    maxLength={20}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        {/* Additional Comments Section */}
        <div className="space-y-4 pt-4 border-t">
          <FormField
            control={form.control}
            name="additionalComments"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Additional Comments (Optional)</FormLabel>
                <FormControl>
                  <Textarea
                    placeholder="Any additional information you'd like to share with us..."
                    className="min-h-[80px]"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        {/* Navigation Buttons */}
        <div className="flex flex-col gap-3 pt-4 border-t border-gray-100">
          <div className="flex items-center justify-between gap-2.5 sm:gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onBack}
              disabled={isProcessing}
              className="h-9 sm:h-10 rounded-lg shrink-0 px-3 sm:px-4 text-sm font-medium border border-gray-300 text-gray-700 enabled:hover:bg-gray-50 enabled:hover:text-gray-900 cursor-pointer"
            >
              <ArrowLeft className="mr-1 h-4 w-4 shrink-0" />
              Back
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isProcessing}
              className={`h-9 sm:h-10 rounded-lg min-w-0 flex-1 sm:flex-initial px-4 sm:px-5 text-sm font-semibold text-white cursor-pointer transition-colors disabled:bg-gray-300 disabled:text-gray-500 disabled:opacity-100 disabled:cursor-not-allowed ${
                isLast && isFreeOrder
                  ? "bg-green-600 enabled:hover:bg-green-700"
                  : "bg-orange-500 enabled:hover:bg-orange-600"
              }`}
            >
              {isProcessing ? (
                <>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin shrink-0" />
                  <span className="truncate">
                    {isLast && isFreeOrder ? "Completing Order..." : "Processing..."}
                  </span>
                </>
              ) : (
                <>
                  <span className="truncate">
                    {isLast
                      ? isFreeOrder
                        ? "Complete Order"
                        : "Continue to Payment"
                      : "Next Registration"}
                  </span>
                  {!(isLast && isFreeOrder) && (
                    <ArrowRight className="ml-1.5 h-4 w-4 shrink-0" />
                  )}
                </>
              )}
            </Button>
          </div>
          <div className="text-center">
            <button
              type="button"
              onClick={onGoToCart}
              disabled={isProcessing}
              className="text-xs text-gray-500 underline underline-offset-2 enabled:hover:text-gray-800 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Back to Review Cart
            </button>
          </div>
        </div>
      </form>
    </Form>
  );
}
