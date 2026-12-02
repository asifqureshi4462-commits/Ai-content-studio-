import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, Film, ShieldCheck, Sparkles } from 'lucide-react';
import { BrandMark, STUDIO_HERO_URL } from './BrandMark.tsx';

interface OnboardingFlowProps {
  onFinish: () => void;
}

const SLIDES = [
  {
    title: 'Unified Growth for YouTube, Instagram & Facebook',
    description:
      'Connect official OAuth accounts, track platform-specific metrics without mixing definitions, and run daily AI topic research in English, Hindi, or Hinglish.',
    icon: Sparkles,
  },
  {
    title: 'Real FFmpeg + Multimodal Video Studio',
    description:
      'Upload finished MP4 or MOV files privately. Extract metadata, audio transcripts, and keyframes to craft separate SEO packages and validate thumbnails.',
    icon: Film,
  },
  {
    title: 'Human-Approved Smart Publishing',
    description:
      'AI prepares titles, captions, tags, and Asia/Kolkata schedule recommendations — nothing enters the publishing queue until you explicitly approve it.',
    icon: ShieldCheck,
  },
];

export const OnboardingFlow: React.FC<OnboardingFlowProps> = ({ onFinish }) => {
  const [step, setStep] = useState(0);
  const current = SLIDES[step];
  const Icon = current.icon;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100 flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-4xl grid lg:grid-cols-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden shadow-xl">
        <div className="relative h-56 lg:h-auto bg-slate-900">
          <img
            src={STUDIO_HERO_URL}
            alt="Creator production desk"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover opacity-85"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#090D16] via-[#090D16]/40 to-transparent" />
          <div className="absolute bottom-4 left-4 right-4 flex items-center gap-3">
            <BrandMark size="md" />
            <div>
              <div className="text-sm font-bold text-white">NEXORA AI</div>
              <div className="text-xs text-cyan-300">AI Creator Growth Studio</div>
            </div>
          </div>
        </div>

        <div className="p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Step {step + 1} of {SLIDES.length}
              </span>
              <button
                type="button"
                onClick={onFinish}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 min-h-[40px] px-2"
              >
                Skip
              </button>
            </div>

            <div className="mt-6 w-11 h-11 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-500">
              <Icon className="w-5 h-5" />
            </div>

            <h2 className="mt-5 text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
              {current.title}
            </h2>
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {current.description}
            </p>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              {SLIDES.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  aria-label={`Go to step ${idx + 1}`}
                  onClick={() => setStep(idx)}
                  className={`h-2 rounded-full transition-all ${
                    idx === step ? 'w-7 bg-cyan-500' : 'w-2 bg-slate-300 dark:bg-slate-700'
                  }`}
                />
              ))}
            </div>

            {step < SLIDES.length - 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => s + 1)}
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-cyan-500 transition-colors min-h-[44px]"
              >
                <span>Next</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onFinish}
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-cyan-500 transition-colors min-h-[44px]"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Enter Studio</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
