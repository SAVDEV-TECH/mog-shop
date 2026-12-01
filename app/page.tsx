import React from 'react';
import ProdPage, { type ProductsParam } from '@/components/ProdPage';
import Hero from '@/components/Hero';
import { ProductProvider } from '@/context/ProductSortContext';
import { getAllProducts } from '@/lib/products';

export const revalidate = 60;

export default async function Home() {
  let initialProducts: ProductsParam[] = [];
  try {
    const raw = await getAllProducts();
    initialProducts = raw.map((p) => ({
      id: p.id,
      name: p.name,
      price: p.price,
      wholesalePrice: p.wholesalePrice,
      minWholesaleQty: p.minWholesaleQty,
      rating: p.rating,
      reviewCount: p.reviewCount,
      category: p.category,
      imageUrl: p.imageUrl,
      slug: p.slug,
    }));
  } catch (err) {
    console.warn('SSR product prefetch skipped:', err);
  }

  return (
    <ProductProvider>
      <main className="bg-white dark:bg-[#0a0a0a]">
        <Hero />
        <div className="py-12 md:py-20">
          <ProdPage initialProducts={initialProducts} />
        </div>
      </main>
    </ProductProvider>
  );
}
