"use client";

import StickyHeader from "./StickyHeader";
import HeroSection from "./HeroSection";
import ProblemSection from "./ProblemSection";
import PipelineSection from "./PipelineSection";
import TrustSection from "./TrustSection";
import SignInSection from "./SignInSection";
import Footer from "./Footer";

export default function LoginPage({ demo }: { demo: boolean }) {
  return (
    <div className="flex flex-col min-h-screen">
      <StickyHeader />
      <div className="flex-1">
        <HeroSection />
        <ProblemSection />
        <PipelineSection />
        <TrustSection />
        <SignInSection demo={demo} />
      </div>
      <Footer />
    </div>
  );
}
