import assert from 'node:assert/strict'
import test from 'node:test'
import { Packer, Paragraph, Table } from 'docx'
import type { JSONContent } from '@tiptap/core'
import { convertNoteContent, createNoteDocxDocument } from '../src/notes/noteDocx.js'

test('converts note text and tables into a valid DOCX document', async () => {
  const content: JSONContent = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Formatted text', marks: [{ type: 'bold' }] }] },
      {
        type: 'table',
        content: [{
          type: 'tableRow',
          content: [
            { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Header' }] }] },
            { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Cell' }] }] },
          ],
        }],
      },
    ],
  }

  const blocks = convertNoteContent(content)
  assert.ok(blocks[0] instanceof Paragraph)
  assert.ok(blocks[1] instanceof Table)

  const buffer = await Packer.toBuffer(createNoteDocxDocument('Exported note', content))
  assert.equal(buffer.subarray(0, 2).toString(), 'PK')
  assert.ok(buffer.length > 1000)
})
