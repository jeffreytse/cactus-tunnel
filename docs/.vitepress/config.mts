import { defineConfig } from "vitepress";
import pkg from "../../package.json";

const repo = "https://github.com/jeffreytse/cactus-tunnel";
const hostname = "https://cactus-tunnel.jeffreytse.net";
const image = `${hostname}/share.png`;

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", name: "Cactus Tunnel", url: `${hostname}/` },
    {
      "@type": "SoftwareApplication",
      name: "Cactus Tunnel",
      description:
        "A TCP tunnel over WebSocket that can run through a web browser.",
      url: `${hostname}/`,
      image,
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Linux, macOS, Windows",
      license: "https://opensource.org/licenses/MIT",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      author: {
        "@type": "Person",
        name: "Jeffrey Tse",
        url: "https://jeffreytse.net",
      },
      sameAs: [repo, "https://www.npmjs.com/package/cactus-tunnel"],
    },
  ],
};

export default defineConfig({
  lang: "en-US",
  title: "Cactus Tunnel",
  description: "A TCP tunnel over WebSocket and browser.",
  cleanUrls: true,
  lastUpdated: true,
  sitemap: { hostname },

  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: "/logo.svg" }],
    ["meta", { name: "theme-color", content: "#fddd02" }],
    ["meta", { property: "og:type", content: "website" }],
    ["meta", { property: "og:site_name", content: "Cactus Tunnel" }],
    ["meta", { property: "og:image", content: image }],
    ["meta", { property: "og:image:width", content: "1200" }],
    ["meta", { property: "og:image:height", content: "630" }],
    [
      "meta",
      {
        property: "og:image:alt",
        content:
          "A tunnel between two cacti passes under a firewall, through a browser window",
      },
    ],
    ["meta", { name: "twitter:card", content: "summary_large_image" }],
  ],

  transformHead({ pageData, title, description }) {
    if (pageData.relativePath === "404.md") return [];
    const path = pageData.relativePath
      .replace(/(^|\/)index\.md$/, "$1")
      .replace(/\.md$/, "");
    const url = `${hostname}/${path}`;
    return [
      ["link", { rel: "canonical", href: url }],
      ["meta", { property: "og:url", content: url }],
      ["meta", { property: "og:title", content: title }],
      ["meta", { property: "og:description", content: description }],
      ...(path === ""
        ? [
            [
              "script",
              { type: "application/ld+json" },
              JSON.stringify(structuredData),
            ] as [string, Record<string, string>, string],
          ]
        : []),
    ];
  },

  themeConfig: {
    // for Unreleased.vue
    version: pkg.version,
    logo: { src: "/logo.svg", alt: "" },

    nav: [
      { text: "Guide", link: "/guide/getting-started", activeMatch: "/guide/" },
      { text: "How-to", link: "/how-to/ssh", activeMatch: "/how-to/" },
      { text: "Reference", link: "/manual" },
      { text: "Contributing", link: `${repo}/blob/develop/CONTRIBUTING.md` },
      {
        text: `v${pkg.version}`,
        items: [{ text: "All releases", link: `${repo}/releases` }],
      },
    ],

    sidebar: [
      {
        text: "Guide",
        items: [
          { text: "Getting started", link: "/guide/getting-started" },
          { text: "How it works", link: "/guide/how-it-works" },
          { text: "Questions", link: "/guide/questions" },
        ],
      },
      {
        text: "How-to",
        items: [
          { text: "SSH through the browser", link: "/how-to/ssh" },
          { text: "Strict networks", link: "/how-to/strict-networks" },
          { text: "Databases and APIs", link: "/how-to/databases-and-apis" },
          {
            text: "Reach internal resources",
            link: "/how-to/internal-resources",
          },
          { text: "Protect the server", link: "/how-to/security" },
          { text: "Troubleshooting", link: "/how-to/troubleshooting" },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "Command line", link: "/manual" },
          { text: "Node.js package", link: "/package" },
        ],
      },
    ],

    socialLinks: [{ icon: "github", link: repo }],
    editLink: {
      pattern: `${repo}/edit/develop/docs/:path`,
      text: "Edit this page on GitHub",
    },
    search: { provider: "local" },
    outline: [2, 3],
    footer: {
      message: `©2022 Project <a href="${repo}">Cactus Tunnel</a>. Released under the <a href="${repo}/blob/main/LICENSE">MIT License</a>.`,
      copyright: `Built with ❤︎ by <a href="https://github.com/jeffreytse">jeffreytse</a> and <a href="${repo}/graphs/contributors">contributors</a>`,
    },
  },
});
