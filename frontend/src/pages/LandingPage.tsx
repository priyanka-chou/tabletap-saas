import {
  CTABanner,
  FeatureStrip,
  Footer,
  Hero,
  HowItWorks,
  Navbar,
  Pricing,
} from "../components/landing";

const LandingPage = () => (
  <div className="min-h-screen bg-white font-sans text-slate-900 antialiased">
    <Navbar />
    <main>
      <Hero />
      <FeatureStrip />
      <HowItWorks />
      <Pricing />
      <CTABanner />
    </main>
    <Footer />
  </div>
);

export default LandingPage;
