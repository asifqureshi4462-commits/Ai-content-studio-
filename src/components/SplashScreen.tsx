import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import { BrandMark } from './BrandMark.tsx';

interface SplashScreenProps {
  onComplete: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ onComplete }) => {
  useEffect(() => {
    const timer = setTimeout(onComplete, 950);
    return () => clearTimeout(timer);
  }, [onComplete]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#090D16] text-slate-100 px-6 overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute w-96 h-96 rounded-full bg-cyan-500/10 blur-3xl -translate-y-12"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute w-80 h-80 rounded-full bg-indigo-500/10 blur-3xl translate-y-16"
      />

      <motion.div
        initial={{ opacity: 0, scale: 0.92 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        className="relative flex flex-col items-center text-center max-w-sm"
      >
        <BrandMark size="xl" className="shadow-2xl shadow-cyan-950/50" />

        <h1 className="mt-6 text-2xl sm:text-3xl font-bold tracking-tight text-white">
          NEXORA AI
        </h1>
        <p className="mt-1.5 text-sm font-medium text-cyan-400">
          AI Creator Growth Studio
        </p>
        <p className="mt-2 text-xs text-slate-400">
          Enter the Next Dimension of Intelligence
        </p>

        <div className="mt-7 w-40 h-1 bg-slate-800 rounded-full overflow-hidden">
          <motion.div
            initial={{ x: '-100%' }}
            animate={{ x: '100%' }}
            transition={{ repeat: Infinity, duration: 1.1, ease: 'easeInOut' }}
            className="h-full w-1/2 bg-gradient-to-r from-cyan-500 to-indigo-500 rounded-full"
          />
        </div>

        <button
          type="button"
          onClick={onComplete}
          className="mt-6 text-xs text-slate-500 hover:text-slate-300 transition-colors min-h-[44px] px-4"
        >
          Continue
        </button>
      </motion.div>
    </div>
  );
};
