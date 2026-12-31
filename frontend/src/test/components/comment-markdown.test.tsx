import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef, useState } from "react"
import { describe, expect, it } from "vitest"
import CommentMarkdown from "@/components/todos/edit-todo-modal/comment-markdown"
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

  it("requires a second action for HTTP and exposes the real host, regardless of caption", async () => {
    const user = userEvent.setup()
    render(<CommentMarkdown source="[example.com](http://example.org:8080/doc)" />)
    expect(screen.queryByRole("link")).toBeNull()
    await user.click(screen.getByRole("button", { name: /example\.org:8080/ }))
    expect(screen.getByRole("link", { name: "Open link" })).toHaveAttribute("href", "http://example.org:8080/doc")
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
  })
})
