import React, { useState } from 'react';

export const NEXORA_LOGO_URL = '/src/assets/images/nexora_brand_logo_1796197369510.jpg';
export const STUDIO_HERO_URL = '/src/assets/images/creator_studio_hero_1796197370039.jpg';
export const OWNER_AVATAR_URL = '/src/assets/images/owner_avatar_1796197370380.jpg';

interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({ size = 'md', className = '' }) => {
  const [imgFailed, setImgFailed] = useState(false);

  const dims =
    size === 'sm' ? 'w-8 h-8 rounded-lg' :
    size === 'md' ? 'w-11 h-11 rounded-xl' :
    size === 'lg' ? 'w-16 h-16 rounded-2xl' :
    'w-24 h-24 rounded-2xl';

  if (imgFailed) {
    return (
      <div className={`${dims} ${className} bg-[#090D16] border border-cyan-500/30 flex items-center justify-center shrink-0 overflow-hidden`}>
        <img src="/icon.svg" alt="Nexora AI official logo" className="w-full h-full object-contain" />
      </div>
    );
  }

  return (
    <div className={`${dims} ${className} bg-[#090D16] border border-slate-800/80 flex items-center justify-center shrink-0 overflow-hidden`}>
      <img
        src={NEXORA_LOGO_URL}
        alt="Nexora AI official logo"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="w-full h-full object-contain"
      />
    </div>
  );
};
