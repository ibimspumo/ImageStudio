import { create } from 'zustand'

/** What the search field narrows the wall down by. */
interface GalleryFilterState {
  searchQuery: string
  filterDateRange: 'today' | 'week' | 'month' | 'all' | null
  sortBy: 'newest' | 'oldest'
  favoritesOnly: boolean
  filterTags: string[]

  setSearchQuery: (q: string) => void
  setFilterDateRange: (range: 'today' | 'week' | 'month' | 'all' | null) => void
  setSortBy: (sort: 'newest' | 'oldest') => void
  setFavoritesOnly: (v: boolean) => void
  setFilterTags: (tags: string[]) => void
  /** Back to everything, newest first. */
  clearFilters: () => void
  hasActiveFilters: () => boolean
}

export const useGalleryFilterStore = create<GalleryFilterState>((set, get) => ({
  searchQuery: '',
  filterDateRange: null,
  sortBy: 'newest',
  favoritesOnly: false,
  filterTags: [],

  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setFilterDateRange: (filterDateRange) => set({ filterDateRange }),
  setSortBy: (sortBy) => set({ sortBy }),
  setFavoritesOnly: (favoritesOnly) => set({ favoritesOnly }),
  setFilterTags: (filterTags) => set({ filterTags }),
  clearFilters: () => set({ searchQuery: '', filterDateRange: null, favoritesOnly: false, filterTags: [], sortBy: 'newest' }),
  hasActiveFilters: () => {
    const s = get()
    return !!(s.searchQuery || s.filterDateRange || s.favoritesOnly || s.filterTags.length)
  },
}))
