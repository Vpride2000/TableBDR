import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx'
import type { JSONContent } from '@tiptap/core'
import type { ParagraphChild } from 'docx'
import { isSafeNoteLink } from '../../shared/noteFormatting'

type DocxBlock = Paragraph | Table

const DOCX_PAGE_WIDTH = 9360

function docxColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const color = value.trim().replace(/^#/, '')
  if (/^[\da-f]{6}$/i.test(color)) return color.toUpperCase()
  if (/^[\da-f]{3}$/i.test(color)) return [...color].map((part) => `${part}${part}`).join('').toUpperCase()
  return undefined
}

function runOptions(node: JSONContent, text: string) {
  const marks = node.marks ?? []
  const textStyle = marks.find((mark) => mark.type === 'textStyle')?.attrs ?? {}
  const highlight = marks.find((mark) => mark.type === 'highlight')?.attrs
  const fontSize = typeof textStyle.fontSize === 'string' ? Number.parseFloat(textStyle.fontSize) : NaN

  return {
    text,
    bold: marks.some((mark) => mark.type === 'bold'),
    italics: marks.some((mark) => mark.type === 'italic'),
    underline: marks.some((mark) => mark.type === 'underline') ? {} : undefined,
    strike: marks.some((mark) => mark.type === 'strike'),
    size: Number.isFinite(fontSize) && fontSize > 0 ? Math.round(fontSize * 1.5) : undefined,
    color: docxColor(textStyle.color),
    shading: docxColor(highlight?.color) ? { fill: docxColor(highlight?.color) } : undefined,
    font: marks.some((mark) => mark.type === 'code') ? 'Consolas' : typeof textStyle.fontFamily === 'string' ? textStyle.fontFamily : undefined,
  }
}

function inlineRuns(nodes: JSONContent[] = []): ParagraphChild[] {
  return nodes.flatMap((node): ParagraphChild[] => {
    if (node.type === 'hardBreak') return [new TextRun({ break: 1 })]
    if (node.type !== 'text' || typeof node.text !== 'string') return []

    const options = runOptions(node, node.text)
    const textRun = new TextRun(options)
    const href = node.marks?.find((mark) => mark.type === 'link')?.attrs?.href
    return typeof href === 'string' && isSafeNoteLink(href)
      ? [new ExternalHyperlink({ link: href, children: [textRun] })]
      : [textRun]
  })
}

function paragraphAlignment(node: JSONContent): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  switch (node.attrs?.textAlign) {
    case 'center': return AlignmentType.CENTER
    case 'right': return AlignmentType.END
    case 'justify': return AlignmentType.BOTH
    case 'left': return AlignmentType.START
    default: return undefined
  }
}

function textRuns(text: string, font = 'Consolas'): ParagraphChild[] {
  const lines = text.split('\n')
  return lines.flatMap((line, index) => [
    ...(index > 0 ? [new TextRun({ break: 1 })] : []),
    ...(line ? [new TextRun({ text: line, font })] : []),
  ])
}

function convertTable(node: JSONContent): Table {
  const rows = node.content ?? []
  const columnCount = Math.max(1, ...rows.map((row) => row.content?.length ?? 0))
  const baseWidth = Math.floor(DOCX_PAGE_WIDTH / columnCount)
  const columnWidths = Array.from({ length: columnCount }, (_, index) =>
    index === columnCount - 1 ? DOCX_PAGE_WIDTH - baseWidth * (columnCount - 1) : baseWidth)

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths,
    rows: rows.map((row) => new TableRow({
      children: Array.from({ length: columnCount }, (_, index) => {
        const cell = row.content?.[index]
        const children = cell ? (cell.content ?? []).flatMap((child) => convertBlock(child)) : []
        return new TableCell({
          children: children.length > 0 ? children : [new Paragraph('')],
          width: { size: columnWidths[index], type: WidthType.DXA },
          ...(cell?.type === 'tableHeader' ? { shading: { fill: 'D9EAF7' } } : {}),
        })
      }),
    })),
  })
}

function convertList(node: JSONContent, depth = 0): DocxBlock[] {
  const items = node.content ?? []
  const ordered = node.type === 'orderedList'
  let number = typeof node.attrs?.start === 'number' ? node.attrs.start : 1

  return items.flatMap((item) => {
    const isTaskList = node.type === 'taskList'
    const marker = isTaskList
      ? (item.attrs?.checked === true ? '☑ ' : '☐ ')
      : ordered ? `${number}. ` : '• '
    number += 1
    let markerPending = true

    return (item.content ?? []).flatMap((child) => {
      if (child.type === 'bulletList' || child.type === 'orderedList' || child.type === 'taskList') {
        markerPending = false
        return convertList(child, depth + 1)
      }

      const converted = convertBlock(child, markerPending ? marker : '', depth)
      if (converted.some((block) => block instanceof Paragraph)) markerPending = false
      return converted
    })
  })
}

function convertBlock(node: JSONContent, prefix = '', depth = 0): DocxBlock[] {
  switch (node.type) {
    case 'paragraph':
    case 'heading': {
      const heading = node.type === 'heading'
        ? [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][
          Math.max(0, Math.min(2, Number(node.attrs?.level ?? 1) - 1))
        ]
        : undefined
      return [new Paragraph({
        children: [...(prefix ? [new TextRun({ text: prefix })] : []), ...inlineRuns(node.content)],
        heading,
        alignment: paragraphAlignment(node),
        indent: depth > 0 ? { left: 360 * depth } : undefined,
        spacing: { after: 120 },
      })]
    }
    case 'codeBlock': {
      const codeText = (node.content ?? []).map((child) => child.text ?? '').join('')
      return [new Paragraph({
        children: [...(prefix ? [new TextRun({ text: prefix })] : []), ...textRuns(codeText)],
        shading: { fill: 'F2F2F2' },
        indent: depth > 0 ? { left: 360 * depth } : undefined,
        spacing: { after: 120 },
      })]
    }
    case 'blockquote':
      return (node.content ?? []).flatMap((child) => convertBlock(child, prefix, depth + 1))
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return convertList(node, depth)
    case 'table':
      return [convertTable(node)]
    default:
      return (node.content ?? []).flatMap((child) => convertBlock(child, prefix, depth))
  }
}

export function convertNoteContent(content: JSONContent): DocxBlock[] {
  return (content.content ?? []).flatMap((node) => convertBlock(node))
}

export function createNoteDocxDocument(title: string, content: JSONContent): Document {
  const children: DocxBlock[] = []
  if (title.trim()) {
    children.push(new Paragraph({
      text: title.trim(),
      heading: HeadingLevel.TITLE,
      spacing: { after: 240 },
    }))
  }
  children.push(...convertNoteContent(content))
  if (children.length === 0) children.push(new Paragraph(''))
  return new Document({ sections: [{ children }] })
}

export async function downloadNoteAsDocx(title: string, content: JSONContent): Promise<void> {
  const blob = await Packer.toBlob(createNoteDocxDocument(title, content))
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  const safeTitle = Array.from(title.trim(), (character) =>
    character.charCodeAt(0) < 32 || /[<>:"/\\|?*]/.test(character) ? '-' : character,
  ).join('').replace(/[. ]+$/, '').slice(0, 100)

  link.href = objectUrl
  link.download = `${safeTitle || 'Заметка'}.docx`
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0)
  }
}
