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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react";
import { formatPhoneNumber, formatPhoneNumberInput, usPhoneNumberSchema } from "@/lib/utils";

// Zod schema for junior checkout form
const juniorCheckoutSchema = z.object({
  // Parent/Guardian Information
  primaryContactFirstName: z.string().trim().min(1, "First name is required"),
  primaryContactLastName: z.string().trim().min(1, "Last name is required"),
  primaryContactEmail: z.string().trim().email("Invalid email address"),
  primaryContactPhone: usPhoneNumberSchema,
  phoneType: z.enum(["mobile", "home", "work"]),
  preferredContactMethod: z.enum(["text", "email"]),

  // Child Information
  childFirstName: z.string().trim().min(1, "Child first name is required"),
  childLastName: z.string().trim().min(1, "Child last name is required"),
  childAge: z
    .string()
    .min(1, "Child's age is required")
    .refine((val) => /^\d+$/.test(val.trim()), {
      message: "Must be a valid number",
    })
    .refine((val) => Number(val) >= 4, {
      message: "Child must be at least 4 years old",
    })
    .refine((val) => Number(val) <= 18, {
      message: "Child must be under 19 years old",
    }),
  childExperienceLevel: z.string().min(1, "Experience level is required"),
  hasOwnClubs: z.boolean(),
  friendsToGroupWith: z.string().optional(),
  additionalComments: z.string().optional(),
});

export type JuniorFormData = z.infer<typeof juniorCheckoutSchema>;
export type JuniorSubmittedFormData = Omit<JuniorFormData, "childAge"> & {
  childAge: number;
};

export interface PreviousAdultContactData {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
}

export type JuniorCopySource =
  | { sourceType: "junior"; data: JuniorSubmittedFormData | JuniorFormData }
  | { sourceType: "adult"; data: PreviousAdultContactData };

interface CheckoutJuniorFormProps {
  programId: string;
  programName: string;
  initialData: JuniorSubmittedFormData | JuniorFormData | null;
  onSubmit: (data: JuniorSubmittedFormData) => void;
  onBack: () => void;
  isLast: boolean;
  isFreeOrder?: boolean;
  isProcessing: boolean;
  primaryFormData?: JuniorCopySource | null;
  storageKey: string;
  onGoToCart: () => void;
}

export function CheckoutJuniorForm({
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
}: CheckoutJuniorFormProps) {
  // Normalize initialData to ensure childAge is always a string for the form
  const normalizedInitialData = initialData
    ? {
        ...initialData,
        childAge:
          initialData.childAge == null || Number(initialData.childAge) === 0
            ? ""
            : String(initialData.childAge),
        primaryContactPhone: initialData.primaryContactPhone
          ? formatPhoneNumber(initialData.primaryContactPhone)
          : "",
      }
    : null;

  const form = useForm<JuniorFormData>({
    resolver: zodResolver(juniorCheckoutSchema),
    defaultValues: normalizedInitialData || {
      primaryContactFirstName: "",
      primaryContactLastName: "",
      primaryContactEmail: "",
      primaryContactPhone: "",
      phoneType: "mobile",
      preferredContactMethod: "email",
      childFirstName: "",
      childLastName: "",
      childAge: "",
      childExperienceLevel: "",
      hasOwnClubs: false,
      friendsToGroupWith: "",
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
            const draft = draftData as Partial<
              Record<keyof JuniorFormData, unknown>
            >;
            if (typeof draft.primaryContactFirstName === "string") {
              form.setValue("primaryContactFirstName", draft.primaryContactFirstName);
            }
            if (typeof draft.primaryContactLastName === "string") {
              form.setValue("primaryContactLastName", draft.primaryContactLastName);
            }
            if (typeof draft.primaryContactEmail === "string") {
              form.setValue("primaryContactEmail", draft.primaryContactEmail);
            }
            if (typeof draft.primaryContactPhone === "string") {
              form.setValue(
                "primaryContactPhone",
                formatPhoneNumber(draft.primaryContactPhone),
              );
            }
            if (
              draft.phoneType === "mobile" ||
              draft.phoneType === "home" ||
              draft.phoneType === "work"
            ) {
              form.setValue("phoneType", draft.phoneType);
            }
            if (
              draft.preferredContactMethod === "text" ||
              draft.preferredContactMethod === "email"
            ) {
              form.setValue("preferredContactMethod", draft.preferredContactMethod);
            }
            if (typeof draft.childFirstName === "string") {
              form.setValue("childFirstName", draft.childFirstName);
            }
            if (typeof draft.childLastName === "string") {
              form.setValue("childLastName", draft.childLastName);
            }
            if (draft.childAge != null) {
              form.setValue(
                "childAge",
                Number(draft.childAge) === 0 ? "" : String(draft.childAge),
              );
            }
            if (typeof draft.childExperienceLevel === "string") {
              form.setValue("childExperienceLevel", draft.childExperienceLevel);
            }
            if (typeof draft.hasOwnClubs === "boolean") {
              form.setValue("hasOwnClubs", draft.hasOwnClubs);
            }
            if (typeof draft.friendsToGroupWith === "string") {
              form.setValue("friendsToGroupWith", draft.friendsToGroupWith);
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

  const handleSubmit = (data: JuniorFormData) => {
    // Parse childAge to number and format phone number before submission
    const formattedData: JuniorSubmittedFormData = {
      ...data,
      childAge: parseInt(data.childAge, 10),
      primaryContactPhone: data.primaryContactPhone.replace(/\D/g, ""),
    };
    onSubmit(formattedData);
  };

  const handleCopyParentInfo = () => {
    if (!primaryFormData) return;

    const opts = { shouldDirty: true, shouldValidate: true } as const;

    if (primaryFormData.sourceType === "adult") {
      const adult = primaryFormData.data;
      form.setValue("primaryContactFirstName", adult.firstName, opts);
      form.setValue("primaryContactLastName", adult.lastName, opts);
      form.setValue("primaryContactEmail", adult.email, opts);
      form.setValue(
        "primaryContactPhone",
        formatPhoneNumber(adult.phoneNumber),
        opts,
      );
      return;
    }

    const prevJunior = primaryFormData.data;
    form.setValue(
      "primaryContactFirstName",
      prevJunior.primaryContactFirstName,
      opts,
    );
    form.setValue(
      "primaryContactLastName",
      prevJunior.primaryContactLastName,
      opts,
    );
    form.setValue("primaryContactEmail", prevJunior.primaryContactEmail, opts);
    form.setValue(
      "primaryContactPhone",
      formatPhoneNumber(prevJunior.primaryContactPhone),
      opts,
    );
    form.setValue("phoneType", prevJunior.phoneType, opts);
    form.setValue(
      "preferredContactMethod",
      prevJunior.preferredContactMethod,
      opts,
    );

    // Copy Child Info
    form.setValue("childFirstName", prevJunior.childFirstName, opts);
    form.setValue("childLastName", prevJunior.childLastName, opts);
    form.setValue(
      "childAge",
      Number(prevJunior.childAge) === 0 ? "" : String(prevJunior.childAge),
      opts,
    );
    form.setValue(
      "childExperienceLevel",
      prevJunior.childExperienceLevel,
      opts,
    );
    form.setValue("hasOwnClubs", prevJunior.hasOwnClubs, opts);
    form.setValue(
      "friendsToGroupWith",
      prevJunior.friendsToGroupWith || "",
      opts,
    );
    form.setValue(
      "additionalComments",
      prevJunior.additionalComments || "",
      opts,
    );
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-4 sm:space-y-6">
        {/* Copy Parent Info Callout */}
        {primaryFormData && (
          <div className="bg-green-50 border border-green-200 rounded-lg p-3 sm:p-5 mb-4 sm:mb-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-4">
            <div>
              <h4 className="text-green-900 font-semibold mb-1 text-xs">
                {primaryFormData.sourceType === "adult"
                  ? "Reuse contact details for Parent/Guardian?"
                  : "Repeat details from previous registration?"}
              </h4>
              <p className="text-xs text-green-700">
                {primaryFormData.sourceType === "adult"
                  ? "Copy your name, email, and phone from your previous adult registration into the Parent/Guardian fields."
                  : "Copy parent/guardian and junior golfer details from your previous registration (you can still edit any field)."}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCopyParentInfo}
              className="bg-white text-green-700 border-green-300 enabled:hover:bg-green-50 enabled:hover:text-green-800 enabled:hover:border-green-400 whitespace-nowrap shrink-0"
            >
              {primaryFormData.sourceType === "adult"
                ? "Copy Contact Details"
                : "Copy Previous Details"}
            </Button>
          </div>
        )}

        {/* Primary Contact Section */}
        <div className="space-y-3 sm:space-y-4">
          <h3 className="text-base sm:text-lg font-semibold text-gray-900">
            Parent/Guardian Information
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <FormField
              control={form.control}
              name="primaryContactFirstName"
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
              name="primaryContactLastName"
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
            name="primaryContactEmail"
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
            name="primaryContactPhone"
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
                    maxLength={14}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <FormField
              control={form.control}
              name="phoneType"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Phone Type</FormLabel>
                  <FormControl>
                    <RadioGroup
                      onValueChange={field.onChange}
                      value={field.value}
                      className="flex flex-wrap gap-4"
                    >
                      <div className="flex items-center space-x-2">
                        <RadioGroupItem value="mobile" id="mobile" />
                        <label
                          htmlFor="mobile"
                          className="text-sm font-medium cursor-pointer"
                        >
                          Mobile
                        </label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <RadioGroupItem value="home" id="home" />
                        <label
                          htmlFor="home"
                          className="text-sm font-medium cursor-pointer"
                        >
                          Home
                        </label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <RadioGroupItem value="work" id="work" />
                        <label
                          htmlFor="work"
                          className="text-sm font-medium cursor-pointer"
                        >
                          Work
                        </label>
                      </div>
                    </RadioGroup>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="preferredContactMethod"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Preferred Contact</FormLabel>
                  <FormControl>
                    <RadioGroup
                      onValueChange={field.onChange}
                      value={field.value}
                      className="flex flex-wrap gap-4"
                    >
                      <div className="flex items-center space-x-2">
                        <RadioGroupItem value="text" id="text" />
                        <label
                          htmlFor="text"
                          className="text-sm font-medium cursor-pointer"
                        >
                          Text
                        </label>
                      </div>
                      <div className="flex items-center space-x-2">
                        <RadioGroupItem value="email" id="email-method" />
                        <label
                          htmlFor="email-method"
                          className="text-sm font-medium cursor-pointer"
                        >
                          Email
                        </label>
                      </div>
                    </RadioGroup>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </div>

        {/* Child Information Section */}
        <div className="space-y-3 sm:space-y-4 pt-4 border-t">
          <h3 className="text-base sm:text-lg font-semibold text-gray-900">
            Child Information
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <FormField
              control={form.control}
              name="childFirstName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Child&apos;s First Name *</FormLabel>
                  <FormControl>
                    <Input placeholder="Jane" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="childLastName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Child&apos;s Last Name *</FormLabel>
                  <FormControl>
                    <Input placeholder="Doe" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <FormField
              control={form.control}
              name="childAge"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Child&apos;s Age *</FormLabel>
                  <FormControl>
                      <Input
                        type="number"
                        min="4"
                        max="18"
                        placeholder=""
                        className="bg-white"
                        {...field}
                        value={field.value} // childAge is now a string, so no need for || ""
                        onChange={(e) => field.onChange(e.target.value)} // Keep it as a string in the form state
                      />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="childExperienceLevel"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Experience Level *</FormLabel>
                  <Select
                    onValueChange={(val) => {
                      if (val) field.onChange(val);
                    }}
                    value={field.value ?? ""}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Select level" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="1 - No Experience">
                        1 - No Experience
                      </SelectItem>
                      <SelectItem value="2 - Beginner">2 - Beginner</SelectItem>
                      <SelectItem value="3 - Some Experience">
                        3 - Some Experience
                      </SelectItem>
                      <SelectItem value="4 - Intermediate">
                        4 - Intermediate
                      </SelectItem>
                      <SelectItem value="5 - Advanced">5 - Advanced</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <FormField
            control={form.control}
            name="hasOwnClubs"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Does your child have their own golf clubs?
                </FormLabel>
                <FormControl>
                  <RadioGroup
                    onValueChange={(value) => field.onChange(value === "true")}
                    value={field.value ? "true" : "false"}
                    className="flex flex-wrap gap-4 sm:gap-6"
                  >
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="true" id="has-clubs" />
                      <label
                        htmlFor="has-clubs"
                        className="text-sm font-medium cursor-pointer"
                      >
                        Yes
                      </label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <RadioGroupItem value="false" id="no-clubs" />
                      <label
                        htmlFor="no-clubs"
                        className="text-sm font-medium cursor-pointer"
                      >
                        No, needs to borrow
                      </label>
                    </div>
                  </RadioGroup>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="friendsToGroupWith"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Friends to group with (Optional)</FormLabel>
                <FormControl>
                  <Input
                    placeholder="Names of friends they'd like to be grouped with"
                    {...field}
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
                    placeholder="Any additional information you'd like to share..."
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
