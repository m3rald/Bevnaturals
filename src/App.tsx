import { Suspense, lazy } from 'react';
import { RouterProvider, useRouter } from './lib/router';
import { StoreProvider } from './lib/cart-context';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { CartDrawer } from './components/CartDrawer';
import { HomePage } from './pages/HomePage';
import { SessionsPage } from './pages/SessionsPage';
import { ShopPage } from './pages/ShopPage';
import { ProductPage } from './pages/ProductPage';
import { CartPage } from './pages/CartPage';
import { AboutPage } from './pages/AboutPage';
import { ShippingPage } from './pages/ShippingPage';
import { FaqPage } from './pages/FaqPage';
import { ErrorBoundary } from './components/ErrorBoundary';

const CheckoutPage = lazy(() =>
  import('./pages/CheckoutPage').then((m) => ({ default: m.CheckoutPage }))
);
const OrderThankYouPage = lazy(() =>
  import('./pages/OrderThankYouPage').then((m) => ({ default: m.OrderThankYouPage }))
);
const OrderLookupPage = lazy(() =>
  import('./pages/OrderLookupPage').then((m) => ({ default: m.OrderLookupPage }))
);

function RouteLoadingFallback() {
  return (
    <div className="mx-auto max-w-6xl px-5 sm:px-8 py-20 text-center">
      <p className="text-sm font-medium text-[#5C4E45] dark:text-[#B8AA9B]">Loading page...</p>
    </div>
  );
}

function AppRoutes() {
  const { pathname } = useRouter();
  const cleanPath = pathname.replace(/\/+$/, '') || '/';

  if (cleanPath === '/') return <HomePage />;
  if (cleanPath === '/sessions' || cleanPath === '/shop') return <SessionsPage />;
  if (cleanPath === '/shop/adult') return <ShopPage initialLine="adult" />;
  if (cleanPath === '/shop/kiddies') return <ShopPage initialLine="kiddies" />;
  if (cleanPath === '/shop/combo') return <ShopPage initialLine="combo" />;
  if (cleanPath.startsWith('/product/')) {
    const slug = decodeURIComponent(cleanPath.slice('/product/'.length));
    return <ProductPage slug={slug} />;
  }
  if (cleanPath === '/cart') return <CartPage />;
  if (cleanPath === '/checkout') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <CheckoutPage />
      </Suspense>
    );
  }
  if (cleanPath.startsWith('/order/')) {
    const orderNumber = decodeURIComponent(cleanPath.slice('/order/'.length));
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <OrderThankYouPage orderNumber={orderNumber} />
      </Suspense>
    );
  }
  if (cleanPath === '/about') return <AboutPage />;
  if (cleanPath === '/shipping') return <ShippingPage />;
  if (cleanPath === '/faq') return <FaqPage />;
  if (cleanPath === '/order-lookup' || cleanPath === '/lookup' || cleanPath === '/admin') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <OrderLookupPage />
      </Suspense>
    );
  }

  return <HomePage />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <RouterProvider>
        <StoreProvider>
          <div className="min-h-screen flex flex-col bg-[#F3EBDF] text-[#1C1410] dark:bg-[#14100D] dark:text-[#F3EBDF]">
            <Header />
            <main className="flex-1">
              <AppRoutes />
            </main>
            <Footer />
            <CartDrawer />
          </div>
        </StoreProvider>
      </RouterProvider>
    </ErrorBoundary>
  );
}
