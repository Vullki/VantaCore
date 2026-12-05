import { useEffect, useState } from 'react'
import { Github, Zap, Clock, Home, BookOpen, Scissors } from 'lucide-react'

interface HeaderProps {
  onHistoryToggle?: () => void
  activePath?: string
}

export function Header({ onHistoryToggle, activePath = window.location.pathname }: HeaderProps) {
  const [scrolled, setScrolled] = useState(false)
  const isMemoryLab = activePath.startsWith('/memory-lab')
  const isHome = activePath === '/'

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 100)
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  return (
    <header
      className="sticky top-0 z-[1000] backdrop-blur-[24px]"
      style={{
        background: 'rgba(5, 5, 5, 0.85)',
        borderBottom: `1px solid ${scrolled ? 'rgba(196, 30, 58, 0.15)' : 'rgba(112, 112, 112, 0.1)'}`,
        padding: '0 24px',
        animation: 'headerSlide 0.6s ease-out',
        transition: 'border-color 0.3s',
      }}
    >
      <div className="flex items-center justify-between h-[72px] max-w-full">
        {/* Left */}
        <a href="/" aria-label="Go to VantaCore home" className="header-brand-link">
          <div
            className="w-[42px] h-[42px] rounded-[10px] flex items-center justify-center shrink-0 font-orbitron font-black text-[20px] text-white"
            style={{
              background: 'linear-gradient(135deg, var(--blood-ruby), var(--ruby-deep))',
              boxShadow: '0 0 20px rgba(196,30,58,0.4), 0 0 40px rgba(196,30,58,0.15)',
              animation: 'ruby-pulse 3s ease-in-out infinite',
            }}
          >
            V
          </div>
          <div className="flex flex-col">
            <div className="font-orbitron font-bold text-[18px] tracking-[2px] leading-[1.2]">
              Vanta<span className="text-blood-ruby">Core</span>
            </div>
            <div className="font-orbitron text-[9px] font-medium text-muted-steel tracking-[4px] uppercase leading-[1.2]">
              MEMORY CAPSULE V4.4
            </div>
          </div>
        </a>

        <nav className="site-nav hidden md:flex" aria-label="Primary navigation">
          <a
            href="/"
            className={isHome ? 'site-nav-link active' : 'site-nav-link'}
            aria-current={isHome ? 'page' : undefined}
          >
            <Home size={13} />
            Home
          </a>
          <a
            href="/#tool"
            className="site-nav-link"
          >
            <Zap size={13} />
            Tool
          </a>
          <a
            href="/memory-lab"
            className={isMemoryLab ? 'site-nav-link memory-lab-nav active' : 'site-nav-link memory-lab-nav'}
            aria-current={isMemoryLab ? 'page' : undefined}
          >
            <BookOpen size={13} />
            Memory Lab
          </a>
          <a href="/strip" className="site-nav-link site-nav-stripper">
            <Scissors size={13} />
            Stripper
          </a>
        </nav>

        {/* Right */}
        <div className="flex items-center gap-3">
          <div className="hidden sm:flex lg:hidden xl:flex items-center gap-1.5 whitespace-nowrap font-mono text-[11px] text-obsidian-silver tracking-[0.5px]">
            <Zap size={14} className="text-blood-ruby" />
            <span>100% Client-Side</span>
          </div>
          {/* History Button */}
          <button
            aria-label="Open history"
            onClick={onHistoryToggle}
            className="flex items-center gap-2 px-3 py-2 rounded-[10px] font-orbitron text-[11px] font-semibold tracking-[1px] uppercase text-silver-white cursor-pointer"
            style={{
              background: 'linear-gradient(135deg, rgba(17,17,17,0.9), rgba(10,10,10,0.95))',
              border: '1px solid rgba(112,112,112,0.2)',
              transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
            }}
            onMouseEnter={e => {
              e.currentTarget.style.borderColor = 'rgba(196,30,58,0.4)'
              e.currentTarget.style.boxShadow = '0 0 20px rgba(196,30,58,0.2), 0 0 40px rgba(196,30,58,0.08)'
              e.currentTarget.style.transform = 'translateY(-1px)'
            }}
            onMouseLeave={e => {
              e.currentTarget.style.borderColor = 'rgba(112,112,112,0.2)'
              e.currentTarget.style.boxShadow = 'none'
              e.currentTarget.style.transform = 'translateY(0)'
            }}
          >
            <Clock size={14} />
            <span className="hidden sm:inline">History</span>
          </button>
          {/* GitHub Button */}
          <a
            href="https://github.com/Vullki/VantaCore"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open VantaCore on GitHub"
            className="flex items-center gap-2 px-4 py-2 rounded-[10px] font-orbitron text-[11px] font-semibold tracking-[1px] uppercase text-silver-white cursor-pointer"
            style={{
              background: 'linear-gradient(135deg, rgba(17,17,17,0.9), rgba(10,10,10,0.95))',
              border: '1px solid rgba(112,112,112,0.2)',
              transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
            }}
            onMouseEnter={e => {
              e.currentTarget.style.borderColor = 'rgba(196,30,58,0.4)'
              e.currentTarget.style.boxShadow = '0 0 20px rgba(196,30,58,0.2), 0 0 40px rgba(196,30,58,0.08)'
              e.currentTarget.style.transform = 'translateY(-1px)'
            }}
            onMouseLeave={e => {
              e.currentTarget.style.borderColor = 'rgba(112,112,112,0.2)'
              e.currentTarget.style.boxShadow = 'none'
              e.currentTarget.style.transform = 'translateY(0)'
            }}
          >
            <Github size={16} />
            <span className="hidden sm:inline">GitHub</span>
          </a>
        </div>
      </div>
    </header>
  )
}
