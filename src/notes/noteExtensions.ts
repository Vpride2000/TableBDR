import StarterKit from '@tiptap/starter-kit'
import { Color } from '@tiptap/extension-color'
import { Highlight } from '@tiptap/extension-highlight'
import { TableKit, TableRow } from '@tiptap/extension-table'
import { TaskItem } from '@tiptap/extension-task-item'
import { TaskList } from '@tiptap/extension-task-list'
import { TextAlign } from '@tiptap/extension-text-align'
import { FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style'
import { isSafeNoteLink } from '../../shared/noteFormatting'

const ResizableTableRow = TableRow.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      height: {
        default: null,
        parseHTML: (element) => {
          const height = Number.parseFloat(element.style.height)
          return Number.isFinite(height) && height > 0 ? Math.round(height) : null
        },
        renderHTML: (attributes) => {
          const height = Number(attributes.height)
          return Number.isFinite(height) && height > 0 ? { style: `height: ${Math.round(height)}px` } : {}
        },
      },
    }
  },
})

export const noteExtensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    horizontalRule: false,
    trailingNode: false,
    link: {
      openOnClick: true,
      autolink: false,
      isAllowedUri: (url) => isSafeNoteLink(url),
    },
  }),
  TextStyle,
  Color,
  FontFamily,
  FontSize,
  Highlight.configure({ multicolor: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  TableKit.configure({
    table: { resizable: true, cellMinWidth: 40 },
    tableRow: false,
  }),
  ResizableTableRow,
  TaskList,
  TaskItem.configure({ nested: true, a11y: { checkboxLabel: (node) => `Задача: ${node.textContent || 'без названия'}` } }),
]
