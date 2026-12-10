import { useGalleryStore } from '../stores/gallery-store'
import { useCropStore } from '../stores/crop-store'

/** UI and MCP navigate(create_variant) share this exact source-reference draft. */
export function prepareImageVariant(imageId: string): void {
  const image = useGalleryStore.getState().images.find(item => item.id === imageId)
  if (!image?.filePath || image.isLoading || image.error) {
    throw new Error('Wähle ein fertig erstelltes Bild für eine neue Variante.')
  }
  useCropStore.getState().setPendingReuse(
    '[Image 1] als Ausgangsbild verwenden. ',
    [image.filePath], undefined, image.seed,
    {
      isPrint: image.isPrint, printFormat: image.printFormat, printStyle: image.printStyle, printMetaPrompt: image.printMetaPrompt,
      aspectRatio: image.aspectRatio, resolution: image.resolution,
      background: image.hasAlpha ? 'transparent' : undefined,
      thinkingLevel: image.generationOptions?.thinkingLevel,
    },
  )
}
