import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within } from "storybook/test";
import { PublishedHtmlLinkField, PublishedPageLinkField } from "@/features/website-builder/PublishedPageLinkField";
import { findNewInvalidPageLinks } from "@/features/website-builder/websiteLinkValidation";

const meta = {
  title: "Website Builder/Published Page Link",
  component: PublishedPageLinkField,
  args: {
    value: "/old-page",
    onChange: () => {},
    pages: [{ label: "Home", href: "/" }, { label: "Contact", href: "/contact" }],
    pagesStatus: "ready",
    domains: ["example.com"],
    domainsStatus: "ready",
  },
  render: function LinkFieldStory(args) {
    const [value, setValue] = useState(args.value);
    return <PublishedPageLinkField {...args} value={value} onChange={setValue} />;
  },
} satisfies Meta<typeof PublishedPageLinkField>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SelectPublishedPage: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/Current link \/old-page is not a published page/)).toBeVisible();
    const select = canvas.getByRole("combobox", { name: "Link destination" });
    await userEvent.selectOptions(select, "/contact");
    await expect(select).toHaveValue("/contact");
    await expect(canvas.queryByText(/Current link \/old-page/)).not.toBeInTheDocument();
    await userEvent.selectOptions(select, "");
    await expect(select).toHaveValue("");
  },
};

export const ExternalAndInternalLinks: Story = {
  args: { value: "" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.selectOptions(canvas.getByRole("combobox"), "__custom");
    const input = canvas.getByRole("textbox", { name: "External, phone, email or anchor link" });
    await userEvent.type(input, "https://example.com/missing");
    await userEvent.click(canvas.getByRole("button", { name: "Apply" }));
    await expect(canvas.getByRole("alert")).toBeVisible();
    await userEvent.clear(input);
    await userEvent.type(input, "https://other.example/book");
    await userEvent.click(canvas.getByRole("button", { name: "Apply" }));
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument();
    await expect(canvas.queryByText(/Apply the link before saving/)).not.toBeInTheDocument();
  },
};

export const PageListError: Story = {
  args: { value: "", pagesStatus: "error" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/Unable to load published pages/)).toBeVisible();
    await expect(canvas.queryByRole("option", { name: /Contact/ })).not.toBeInTheDocument();
  },
};

export const PreserveSameDomainLink: Story = {
  args: { value: "https://www.example.com/contact?from=footer#form" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("combobox")).toHaveValue("__current");
    await expect(canvas.queryByText(/not a published page/)).not.toBeInTheDocument();
  },
};

export const ValidateBlockLinks: Story = {
  play: async () => {
    const pages = [{ label: "Home", href: "/" }, { label: "Contact", href: "/contact" }];
    const validate = (content: unknown, original?: unknown, pagesReady = true, domainsReady = true) =>
      findNewInvalidPageLinks(content, original, pages, ["example.com"], pagesReady, domainsReady);
    await expect(validate({ cards: [{ href: "/missing" }], secondary_cta_url: "/draft" })).toEqual(["/missing", "/draft"]);
    await expect(validate({ html: '<a href="/missing">Broken</a><a href="/contact?x=1#form">Contact</a>' })).toEqual(["/missing"]);
    await expect(validate({ href: "https://www.example.com/missing" })).toEqual(["https://www.example.com/missing"]);
    await expect(validate({ links: [{ href: "/contact?x=1#form" }, { href: "https://elsewhere.com/" }, { href: "tel:123" }, { href: "#top" }] })).toEqual([]);
    await expect(validate({ href: "/old" }, { href: "/old" })).toEqual([]);
    await expect(validate({ href: "/old" })).toEqual(["/old"]);
    await expect(validate({ href: "/contact" }, undefined, false)).toEqual(["/contact"]);
    await expect(validate({ href: "https://elsewhere.com/" }, undefined, true, false)).toEqual(["https://elsewhere.com/"]);
  },
};

export const InsertHtmlLink: Story = {
  render: function HtmlLinkStory(args) {
    const [html, setHtml] = useState("");
    return <><PublishedHtmlLinkField pages={args.pages} pagesStatus={args.pagesStatus} onInsert={setHtml} /><output>{html}</output></>;
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.selectOptions(canvas.getByRole("combobox", { name: "Published page for text link" }), "/contact");
    await userEvent.type(canvas.getByRole("textbox", { name: "Text for page link" }), "Contact & help");
    await userEvent.click(canvas.getByRole("button", { name: "Insert link at end" }));
    await expect(canvas.getByText('<a href="/contact">Contact &amp; help</a>')).toBeVisible();
  },
};
