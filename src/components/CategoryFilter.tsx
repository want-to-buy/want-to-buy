import { Category, CATEGORY_LABELS, Ad } from '../types';

interface CategoryFilterProps {
  selected: Category | 'all';
  onSelect: (category: Category | 'all') => void;
  ads: Ad[];
}

export default function CategoryFilter({ selected, onSelect, ads }: CategoryFilterProps) {
  const categories: (Category | 'all')[] = ['all', ...(Object.keys(CATEGORY_LABELS) as Category[])];

  const getCount = (cat: Category | 'all') => {
    if (cat === 'all') return ads.length;
    return ads.filter((a) => a.category === cat).length;
  };

  return (
    <div className="flex flex-wrap gap-2">
      {categories.map((cat) => {
        const isActive = selected === cat;
        const label = cat === 'all' ? '🔍 Все' : CATEGORY_LABELS[cat];
        const count = getCount(cat);
        return (
          <button
            key={cat}
            onClick={() => onSelect(cat)}
            className={`px-3 py-2 rounded-xl text-sm font-medium transition-all ${
              isActive
                ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-200 scale-105'
                : 'bg-white text-gray-700 hover:bg-indigo-50 hover:text-indigo-600 shadow-sm'
            }`}
          >
            {label}
            <span className={`ml-1.5 text-xs ${isActive ? 'text-white/70' : 'text-gray-400'}`}>
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
