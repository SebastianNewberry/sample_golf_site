/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    return {
      name: "toski-golf-site",
      removal: input?.stage === "production" ? "retain" : "remove",
      home: "aws",
      // Uncomment when ready to attach a Cloudflare custom domain:
      // providers: {
      //   cloudflare: { package: "@pulumi/cloudflare", version: "6.17.0" },
      // },
    };
  },
  async run() {
    // Required secrets (set via `pnpm sst secret set <NAME> <VALUE>`)
    const databaseUrl = new sst.Secret("DATABASE_URL");
    const stripeSecretKey = new sst.Secret("STRIPE_SECRET_KEY");
    const stripePublishableKey = new sst.Secret(
      "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
    );
    const emailApiKey = new sst.Secret("EMAIL_API_KEY");
    const googleClientId = new sst.Secret("GOOGLE_CLIENT_ID");
    const googleClientSecret = new sst.Secret("GOOGLE_CLIENT_SECRET");

    // Optional config with safe defaults (override per stage via `pnpm sst secret set`)
    const nextPublicAppUrl = new sst.Secret(
      "NEXT_PUBLIC_APP_URL",
      "http://localhost:3000",
    );
    const emailFrom = new sst.Secret("EMAIL_FROM", "");
    const siteOwnerEmail = new sst.Secret("SITE_OWNER_EMAIL", "");
    const salesTaxInclusive = new sst.Secret("SALES_TAX_INCLUSIVE", "false");

    const site = new sst.aws.Nextjs("ToskiGolfSite", {
      link: [
        databaseUrl,
        stripeSecretKey,
        stripePublishableKey,
        emailApiKey,
        googleClientId,
        googleClientSecret,
        nextPublicAppUrl,
        emailFrom,
        siteOwnerEmail,
        salesTaxInclusive,
      ],
      // Client-side (`NEXT_PUBLIC_*`) variables must be passed via `environment`
      // so Next.js can inline them into the browser bundle.
      // Explicitly set NODE_ENV="production" on deployed Lambdas so React loads
      // react.production.js instead of missing react.development.js.
      environment: {
        ...(!$dev ? { NODE_ENV: "production" } : {}),
        NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: stripePublishableKey.value,
        NEXT_PUBLIC_APP_URL: nextPublicAppUrl.value,
      },
      // Uncomment when ready to attach a Cloudflare custom domain:
      // ...(!$dev
      //   ? {
      //       domain: {
      //         name: "toskigolfacademy.com",
      //         redirects: ["www.toskigolfacademy.com"],
      //         dns: sst.cloudflare.dns({
      //           proxy: true,
      //         }),
      //       },
      //     }
      //   : {}),
    });

    return {
      url: site.url,
    };
  },
});
