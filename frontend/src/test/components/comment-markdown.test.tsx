import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef, useState } from "react"
import { describe, expect, it, vi } from "vitest"
import CommentMarkdown, { visibleMarkdown } from "@/components/todos/edit-todo-modal/comment-markdown"
import { CommentFormatting } from "@/components/todos/edit-todo-modal/comment-formatting"
import { commentLink } from "@/components/todos/edit-todo-modal/comment-link"

describe("task comment Markdown", () => {
  it("renders nested markup, lists and tables without turning controls into tasks", () => {
    const { container } = render(<CommentMarkdown source={[
      "# Notes", "", "**Ready *today*** ~~draft~~", "", "> Quoted", "",
      "- [x] Done", "- [ ] Open", "", "3. Third", "", "| Left | Count |", "| --- | ---: |", "| A | 2 |",
    ].join("\n")} />)
    expect(screen.getByRole("heading", { name: "Notes", level: 3 })).toBeVisible()
    expect(container.querySelector("strong > em")).toHaveTextContent("today")
    expect(container.querySelector("s")).toHaveTextContent("draft")
    expect(container.querySelector("blockquote")).toHaveTextContent("Quoted")
    const done = screen.getByRole("checkbox", { name: "Done" })
    expect(done).toBeDisabled()
    expect(done).toBeChecked()
    expect(screen.getByRole("checkbox", { name: "Open" })).not.toBeChecked()
    expect(container.querySelector("ol")).toHaveAttribute("start", "3")
    const table = screen.getByRole("region", { name: "Message table" })
    expect(within(table).getByRole("cell", { name: "2" })).toHaveStyle({ textAlign: "right" })
    expect(table).toHaveAttribute("tabindex", "0")
  })

  it("keeps literal HTML, image descriptions, code, mail and unsupported destinations inert", () => {
    const { container } = render(<CommentMarkdown source={[
      "    https://example.org/code", "", "`https://example.org/word`", "",
      "~~~txt", "https://example.org/line", "~~~", "",
      "<b>raw</b> ![Sketch](https://example.org/pixel.png)", "",
      "person@example.org example.org [local](/docs) [mail](mailto:person@example.org)",
    ].join("\n")} />)
    expect(container.querySelector("img, a, b")).toBeNull()
    expect(container.querySelectorAll("code")).toHaveLength(3)
    expect(container.textContent).toContain("<b>raw</b>")
    expect(container.textContent).toContain("Sketch")
  })

  it("preserves complete hrefs while shortening long paths and keeping the host visible", () => {
    const href = "https://docs.example.org/specification/2026/december/chapter-four/references?view=demo#point"
    render(<CommentMarkdown source={"[**Guide**](" + href + ") and www.example.com/a."} />)
    const link = screen.getByRole("link", { name: /Guide/ })
    expect(within(link).getByText("Guide", { selector: "strong" })).toBeInTheDocument()
    expect(link).toHaveTextContent("docs.example.org/specification/…/references?…#…")
    expect(link).toHaveAttribute("href", href)
    expect(link).toHaveAttribute("rel", expect.stringContaining("noreferrer"))
    expect(screen.getByRole("link", { name: "www.example.com/a" })).toHaveAttribute("href", "https://www.example.com/a")
  })

  it("gives the address control Escape even when a pointer click does not move focus", async () => {
    const user = userEvent.setup()
    const dismiss = vi.fn()
    render(<div onKeyDown={dismiss}><CommentMarkdown source="https://example.org/a?k=one" /></div>)
    const toggle = screen.getByRole("button", { name: /Inspect/ })
    // WebKit can click a button without focusing it.
    fireEvent.click(toggle)
    expect(toggle).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(dismiss).not.toHaveBeenCalled()
  })

  it("distinguishes abbreviated URLs without displaying their hidden query strings", async () => {
    const user = userEvent.setup()
    const { container } = render(<CommentMarkdown source="https://example.org/a?k=one and https://example.org/a?k=two" />)
    expect(container.textContent).not.toContain("k=one")
    expect(screen.getByRole("link", { name: /\[1\]/ })).toHaveAttribute("href", "https://example.org/a?k=one")
    expect(screen.getByRole("link", { name: /\[2\]/ })).toHaveAttribute("href", "https://example.org/a?k=two")
    const inspect = screen.getByRole("button", { name: /Inspect .*\[2\]/ })
    await user.click(inspect)
    expect(screen.getByText("https://example.org/a?k=two")).toBeVisible()
    await user.keyboard("{Escape}")
    expect(inspect).toHaveFocus()
    expect(screen.queryByText("https://example.org/a?k=two")).toBeNull()
  })

  it("keeps the address open for its controls and folds it away when Tab leaves the link", async () => {
    const user = userEvent.setup()
    render(<><CommentMarkdown source="https://example.org/doc?v=first" /><button type="button">Next</button></>)
    const inspect = screen.getByRole("button", { name: /Inspect/ })
    await user.click(inspect)
    await user.tab()
    expect(screen.getByRole("link", { name: "Open link" })).toHaveFocus()
    screen.getByRole("button", { name: "Close" }).focus()
    await user.tab()
    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus()
    expect(inspect).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("https://example.org/doc?v=first")).toBeNull()
  })

  it("requires a second action for HTTP and exposes the real host, regardless of caption", async () => {
    const user = userEvent.setup()
    render(<CommentMarkdown source="[example.com](http://example.org:8080/doc)" />)
    expect(screen.queryByRole("link")).toBeNull()
    await user.click(screen.getByRole("button", { name: /example\.org:8080/ }))
    expect(screen.getByRole("link", { name: "Open link" })).toHaveAttribute("href", "http://example.org:8080/doc")
  })

  it("requires fresh inspection when a link changes in place, even with the same abbreviated label", async () => {
    const user = userEvent.setup()
    const first = "http://example.org/doc?v=first"
    const next = "http://example.org/doc?v=next"
    const { rerender } = render(<CommentMarkdown source={first} />)
    await user.click(screen.getByRole("button", { name: /example\.org/ }))
    await user.click(screen.getByRole("button", { name: "Copy address" }))
    expect(await screen.findByText("Copied")).toBeVisible()
    rerender(<CommentMarkdown source={next} />)
    expect(screen.queryByRole("link")).toBeNull()
    expect(screen.queryByText(next)).toBeNull()
    await user.click(screen.getByRole("button", { name: /example\.org/ }))
    expect(screen.getByRole("button", { name: "Copy address" })).toBeVisible()
    expect(screen.getByRole("link", { name: "Open link" })).toHaveAttribute("href", next)
  })

  it("uses the same abbreviated link in checkbox names and search as in the message", () => {
    const source = "- [x] Read https://example.org/page?hidden=value#section"
    render(<CommentMarkdown source={source} />)
    const label = "Read example.org/page?…#…"
    expect(screen.getByRole("checkbox")).toHaveAccessibleName(label)
    expect(visibleMarkdown(source)).toBe(label)
  })

  it("explains clipboard failure and keeps the address available to copy manually", async () => {
    const user = userEvent.setup()
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("Denied"))
    try {
      const source = "https://example.org/doc?v=first"
      render(<CommentMarkdown source={source} />)
      const inspect = screen.getByRole("button", { name: /Inspect/ })
      await user.click(inspect)
      await user.click(screen.getByRole("button", { name: "Copy address" }))
      expect(await screen.findByRole("status")).toHaveTextContent("Couldn’t copy")
      expect(screen.getByText(source)).toBeVisible()
      await user.keyboard("{Escape}")
      expect(inspect).toHaveFocus()
      expect(screen.queryByRole("status")).toBeNull()
    } finally { copy.mockRestore() }
  })

  it.each(["", "//example.org", "ftp://example.org/", "https://example.org/\nnext", "https://name@example.org",
    "https://example.org/\u202eabc", "https://example.org/%0Adoc", "https://example.org/" + "x".repeat(2050)])(
    "does not activate an unsupported destination #%#", value => {
      expect(commentLink(value)).toBeNull()
    },
  )

  it("handles angle links, references, punctuation and Unicode paths", () => {
    render(<CommentMarkdown source={"[Guide][ref]\n<https://example.org/a> (https://example.org/b_(c))\n\n[ref]: https://example.org/docs"} />)
    expect(screen.getAllByRole("link").map(link => link.getAttribute("href"))).toEqual([
      "https://example.org/docs", "https://example.org/a", "https://example.org/b_(c)",
    ])
    expect(commentLink("https://example.org/%C3%A9tude")?.label).toBe("example.org/étude")
    expect(commentLink("https://münchen.example/docs")?.inspectFirst).toBe(true)
  })

  it("falls back to literal text for oversized input", () => {
    const source = "**bold**" + " ".repeat(2001)
    const { container } = render(<CommentMarkdown source={source} />)
    expect(container.querySelector("strong")).toBeNull()
    expect(container.textContent).toBe(source)
  })
})

function Editor() {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [value, setValue] = useState("")
  return <>
    <textarea aria-label="Message" ref={ref} value={value} onChange={event => setValue(event.target.value)} />
    <CommentFormatting input={ref} onChange={setValue} disabled={false} source={value} />
  </>
}

describe("comment formatting", () => {
  it.each([
    ["Bold", "Plan "],
    ["Italic", "Plan"],
    ["Code", "`draft`"],
  ])("removes %s on a second click without changing adjacent text", async (action, text) => {
    const user = userEvent.setup()
    render(<Editor />)
    const box = screen.getByRole("textbox") as HTMLTextAreaElement
    const source = "A " + text + " B"
    fireEvent.change(box, { target: { value: source } })
    box.setSelectionRange(2, 2 + text.length)
    const button = screen.getByRole("button", { name: action })
    await user.click(button)
    await user.click(button)
    expect(box).toHaveValue(source)
    expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe(text.trim())
  })

  it("allows nested emphasis without mistaking bold for italic", async () => {
    const user = userEvent.setup()
    render(<Editor />)
    const box = screen.getByRole("textbox") as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: "**Plan**" } })
    box.setSelectionRange(2, 6)
    const italic = screen.getByRole("button", { name: "Italic" })
    await user.click(italic)
    expect(box).toHaveValue("***Plan***")
    await user.click(italic)
    expect(box).toHaveValue("**Plan**")
  })

  it("returns to the selected line on closing preview by button or Escape", async () => {
    const user = userEvent.setup()
    render(<Editor />)
    const box = screen.getByRole("textbox") as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: "One\nTwo\nThree" } })
    box.focus()
    box.setSelectionRange(4, 7)
    const preview = screen.getByRole("button", { name: "Preview" })
    await user.click(preview)
    await user.click(preview)
    expect(box).toHaveFocus()
    preview.focus()
    await user.keyboard("{Enter}{Escape}")
    expect(preview).toHaveAttribute("aria-pressed", "false")
    expect(box).toHaveFocus()
    await user.click(preview)
    const region = screen.getByRole("region", { name: "Message preview" })
    region.focus()
    await user.keyboard("{Escape}")
    expect(region).not.toBeInTheDocument()
    expect(box).toHaveFocus()
    expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe("Two")
  })

  it("closes a preview link and the preview on separate Escapes before the host editor", async () => {
    const user = userEvent.setup()
    const dismiss = vi.fn()
    render(<div onKeyDown={dismiss}><Editor /></div>)
    const input = screen.getByRole("textbox") as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: "Docs https://example.org/doc?v=first" } })
    input.setSelectionRange(0, 4)
    await user.click(screen.getByRole("button", { name: "Preview" }))
    const inspect = await screen.findByRole("button", { name: /Inspect/ })
    await user.click(inspect)
    await user.keyboard("{Escape}")
    expect(inspect).toHaveFocus()
    const region = screen.getByRole("region", { name: "Message preview" })
    fireEvent.keyDown(region, { key: "Escape", isComposing: true })
    expect(region).toBeInTheDocument()
    dismiss.mockClear()
    await user.keyboard("{Escape}")
    expect(dismiss).not.toHaveBeenCalled()
    expect(region).not.toBeInTheDocument()
    expect(input).toHaveFocus()
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe("Docs")
    await user.keyboard("{Escape}")
    expect(dismiss).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["Bold", "Plan ", "**Plan** ", "Plan"],
    ["Italic", "ready", "*ready*", "ready"],
    ["Code", "use `here`", "`` use `here` ``", "use `here`"],
    ["Insert link", "Docs", "[Docs](https://example.org)", "https://example.org"],
  ])("inserts %s and restores the intended selection", async (action, text, expected, selection) => {
    render(<Editor />)
    const box = screen.getByRole("textbox") as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: text } })
    box.select()
    await userEvent.click(screen.getByRole("button", { name: action }))
    expect(box).toHaveValue(expected)
    expect(box).toHaveFocus()
    expect(box.value.slice(box.selectionStart, box.selectionEnd)).toBe(selection)
  })

  it("leaves the draft unchanged on overflow", async () => {
    render(<Editor />)
    const box = screen.getByRole("textbox") as HTMLTextAreaElement
    const text = "a".repeat(1999)
    fireEvent.change(box, { target: { value: text } })
    box.select()
    await userEvent.click(screen.getByRole("button", { name: "Bold" }))
    expect(box).toHaveValue(text)
    expect(screen.getByRole("status")).toHaveTextContent("2000")
    fireEvent.change(box, { target: { value: "Short" } })
    expect(screen.queryByRole("status")).toBeNull()
  })
})
