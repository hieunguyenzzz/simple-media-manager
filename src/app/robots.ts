import type { MetadataRoute } from "next";

// Private media manager: nothing here is meant for search engines or AI crawlers
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
