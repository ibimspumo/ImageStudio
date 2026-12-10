import { useState, useEffect, useCallback, useRef } from 'react'
import { Download, ChevronDown } from 'lucide-react'
import { cn } from '../../lib/utils'
import { requireExportSuccess } from '../../lib/export-result'
import { logger } from '../../lib/logger'
import { LiquidTabs } from './LiquidTabs'
import { Toggle } from './sheet'

import { convertImage, type ExportFormat } from '../../lib/image-export'

interface ExportPopoverProps {
  imageSrc: string  // file:// URL or base64 data URL
  defaultName: string
  originalFilePath?: string
  /** Editable layered SVG that belongs to the image; offered as its own format. */
  svgPath?: string
  className?: string
  metadata?: Record<string, string>
}

type ExportChoice = ExportFormat | 'svg'

const FORMAT_LABELS: Record<ExportChoice, string> = {
  png: 'PNG',
  jpeg: 'JPEG',
  webp: 'WebP',
  svg: 'SVG',
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function ExportPopover({ imageSrc, originalFilePath, svgPath, defaultName, className, metadata }: ExportPopoverProps) {
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [format, setFormat] = useState<ExportChoice>('png')
  const [embedMetadata, setEmbedMetadata] = useState(true)
  const [quality, setQuality] = useState(92)
  const [fileSize, setFileSize] = useState<number | null>(null)
  const [isCalculating, setIsCalculating] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(null)
  const choices: ExportChoice[] = svgPath ? ['png', 'jpeg', 'webp', 'svg'] : ['png', 'jpeg', 'webp']
  const choice: ExportChoice = format === 'svg' && !svgPath ? 'png' : format

  // Recalculate file size when format or quality changes
  const recalculate = useCallback(() => {
    if (!imageSrc || !open) return
    setIsCalculating(true)

    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      const converted = choice === 'svg'
        ? window.api.automationReadMedia({ filePath: svgPath! }).then(result => ({ sizeBytes: result.size }))
        : originalFilePath && !originalFilePath.startsWith('data:')
          ? window.api.prepareImageFileExport({ filePath: originalFilePath, format: choice, quality })
          : convertImage(imageSrc, choice, quality)
      converted
        .then(({ sizeBytes }) => setFileSize(sizeBytes))
        .catch((err) => { setFileSize(null); logger.warn('ExportPopover', 'Could not estimate the export size', err) })
        .finally(() => setIsCalculating(false))
    }, 150)
  }, [imageSrc, originalFilePath, svgPath, choice, quality, open])

  useEffect(() => {
    recalculate()
  }, [recalculate])

  const handleQuickSave = async () => {
    setError('')
    try {
      // Follow the extension the caller asked for — writing PNG bytes into a
      // .jpg would produce a file no viewer expects.
      const ext = defaultName.split('.').pop()?.toLowerCase()
      const quickFormat: ExportFormat = ext === 'jpg' || ext === 'jpeg' ? 'jpeg' : ext === 'webp' ? 'webp' : 'png'
      if (originalFilePath && !originalFilePath.startsWith('data:')) {
        const sourceExt = originalFilePath.split('.').pop()?.toLowerCase()
        const matches = quickFormat === 'jpeg' ? ['jpg', 'jpeg'].includes(sourceExt ?? '') : sourceExt === quickFormat
        const filePath = matches ? originalFilePath : (await window.api.prepareImageFileExport({ filePath: originalFilePath, format: quickFormat, quality: 95 })).filePath
        requireExportSuccess(await window.api.exportImageFile(filePath, defaultName))
      } else {
        const { dataUrl } = await convertImage(imageSrc, quickFormat, 95)
        requireExportSuccess(await window.api.exportImage(dataUrl, defaultName))
      }
    } catch (err) {
      setError('Export fehlgeschlagen. Bitte erneut versuchen.')
      logger.error('ExportPopover', 'Quick save failed', err)
    }
  }

  const handleExportWithOptions = async () => {
    setError('')
    try {
      const baseName = defaultName.replace(/\.\w+$/, '')
      if (choice === 'svg') {
        requireExportSuccess(await window.api.exportImageFile(svgPath!, `${baseName}.svg`))
        setOpen(false)
        return
      }
      const name = `${baseName}.${choice === 'jpeg' ? 'jpg' : choice}`
      const embedded = metadata && embedMetadata && choice === 'png' ? metadata : undefined
      if (originalFilePath && !originalFilePath.startsWith('data:')) {
        const prepared = await window.api.prepareImageFileExport({ filePath: originalFilePath, format: choice, quality })
        requireExportSuccess(await window.api.exportImageFile(prepared.filePath, name, embedded))
      } else {
        const { dataUrl } = await convertImage(imageSrc, choice, quality)
        requireExportSuccess(embedded ? await window.api.exportImageWithMetadata(dataUrl, name, embedded) : await window.api.exportImage(dataUrl, name))
      }
      setOpen(false)
    } catch (err) {
      setError('Export fehlgeschlagen. Bitte erneut versuchen.')
      logger.error('ExportPopover', 'Export with options failed', err)
    }
  }

  const showQuality = choice === 'jpeg' || choice === 'webp'
  const size = isCalculating ? '…' : fileSize != null ? formatFileSize(fileSize) : '—'

  return (
    <div className={cn('relative', className)}>
      {/* One click saves the file as it is; the arrow opens format and quality. */}
      <div className="flex items-center">
        <button type="button" onClick={handleQuickSave} className="chip !rounded-r-none !pr-3"><Download className="h-3.5 w-3.5" />Exportieren</button>
        <button type="button" aria-label="Exportoptionen" aria-expanded={open} onClick={() => setOpen(!open)} className="chip ml-px !rounded-l-none !px-2.5">
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-200 ease-[var(--ease-out)]', open && 'rotate-180')} />
        </button>
      </div>

      {error && <p role="alert" className="notice absolute right-0 top-full z-30 mt-2 w-[260px]">{error}</p>}
      {open && (
        <div className="popover animate-scale-in absolute right-0 top-full z-30 mt-2 flex w-[280px] flex-col gap-4 !p-4" style={{ transformOrigin: 'top right' }}>
          <LiquidTabs label="Format" className="w-full [&>button]:!flex-1 [&>button]:!px-2" value={choice} onChange={setFormat}
            tabs={choices.map(value => ({ value, label: FORMAT_LABELS[value], title: value === 'svg' ? 'Die Vektordatei mit Ebenen und editierbarem Text, unverändert wie vom Modell geliefert' : undefined }))} />

          {showQuality && <label className="flex items-center gap-3 text-[12.5px] text-text-muted animate-fade-up">
            Qualität
            <input aria-label="Exportqualität" type="range" min="10" max="100" step="1" value={quality} onChange={event => setQuality(parseInt(event.target.value))} className="min-w-0 flex-1" />
            <span className="w-9 text-right tabular-nums text-text-secondary">{quality} %</span>
          </label>}

          {metadata && choice === 'png' && <Toggle label="Metadaten einbetten" hint="Schreibt Prompt, Modell und Einstellungen in die PNG-Datei." checked={embedMetadata} onChange={setEmbedMetadata} />}

          <button type="button" onClick={handleExportWithOptions} className="send-btn w-full">
            Als {FORMAT_LABELS[choice]} exportieren<span className="font-normal tabular-nums opacity-60" title={choice === 'svg' ? 'Dateigröße' : 'Geschätzte Dateigröße'}>{size}</span>
          </button>
        </div>
      )}
    </div>
  )
}
