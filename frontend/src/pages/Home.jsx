import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion, useReducedMotion } from 'motion/react'
import FadeIn from '../components/motion/FadeIn'
import SceneErrorBoundary from '../components/shared/SceneErrorBoundary'
import { Bookshelf, BookshelfItem, BookshelfTrigger, BookshelfSpine, BookshelfCover } from '../components/ui/chanhdai-bookshelf'

const BOOKS = [
  {
    title: '3D Study Virtual Library',
    height: 348,
    description: 'Study together in a cozy interactive 3D library with live timers, seat selection, and avatar walking animations.',
    spine: '#6849A8',
    spineHighlight: '#B9A4E8',
    cover: '#BBA6E8',
    coverHighlight: '#F3EDFF',
    coverShadow: '#8E73C8',
    edge: '#493176',
  },
  {
    title: 'Study Groups',
    height: 326,
    description: 'Create study groups to share notes, resources, and focus sessions with classmates.',
    spine: '#7A58C1',
    spineHighlight: '#D5C6F2',
    cover: '#D7C8F3',
    coverHighlight: '#FFFFFF',
    coverShadow: '#A88CD8',
    edge: '#5A408F',
  },
  {
    title: '3D Focus Rooms',
    height: 352,
    description: 'Join focused study rooms with shared timers, seat selection, and 3D avatars.',
    spine: '#554080',
    spineHighlight: '#A993D5',
    cover: '#A995D8',
    coverHighlight: '#E8DFFF',
    coverShadow: '#7558B5',
    edge: '#3E2D63',
  },
  {
    title: 'Resource Locker',
    height: 366,
    description: 'Upload, organize, and securely share study files with your groups.',
    spine: '#6849A8',
    spineHighlight: '#C8B6EA',
    cover: '#E1D6F7',
    coverHighlight: '#FFFFFF',
    coverShadow: '#B49ADD',
    edge: '#4C347C',
  },
  {
    title: 'Study Lounge',
    height: 338,
    description: 'Join classmates in a shared space for quiet, collaborative study sessions.',
    spine: '#7052B2',
    spineHighlight: '#C9B9EB',
    cover: '#C6B3EC',
    coverHighlight: '#F6F1FF',
    coverShadow: '#9679CC',
    edge: '#50377F',
  },
  {
    title: 'Task Board',
    height: 320,
    description: 'Plan study tasks on a kanban board with priorities and progress tracking.',
    spine: '#584181',
    spineHighlight: '#AE9AD8',
    cover: '#E9E0FA',
    coverHighlight: '#FFFFFF',
    coverShadow: '#B9A5E4',
    edge: '#453169',
  },
  {
    title: 'Calendar',
    height: 346,
    description: 'Keep study sessions, deadlines, and events organized in one calendar.',
    spine: '#7959BD',
    spineHighlight: '#D4C5F1',
    cover: '#BDA9E8',
    coverHighlight: '#F8F5FF',
    coverShadow: '#8D71C6',
    edge: '#573B91',
  },
]

const FLOATING_BOXES = [
  {
    position: 'left-[3%] top-[7%] sm:left-[8%] sm:top-[25%]',
    duration: 5.8,
    delay: 0,
    rotation: -9,
    front: 'linear-gradient(145deg, #FFFFFF 0%, #E9DFFF 55%, #C9B8E8 100%)',
    top: '#F8F5FF',
    side: '#9B7EDB',
  },
  {
    position: 'right-[3%] top-[9%] sm:right-[8%] sm:top-[23%]',
    duration: 7.1,
    delay: 0.6,
    rotation: 8,
    front: 'linear-gradient(145deg, #E9DFFF 0%, #C9B8E8 60%, #9B7EDB 100%)',
    top: '#FFFFFF',
    side: '#7A58C1',
  },
  {
    position: 'left-[4%] bottom-[5%] sm:left-[16%] sm:bottom-[12%]',
    duration: 6.4,
    delay: 1.1,
    rotation: 7,
    front: 'linear-gradient(145deg, #FFFFFF 0%, #F3ECFE 50%, #B193E3 100%)',
    top: '#FFFFFF',
    side: '#8B6BC7',
  },
  {
    position: 'right-[4%] bottom-[6%] sm:right-[15%] sm:bottom-[11%]',
    duration: 7.8,
    delay: 1.7,
    rotation: -7,
    front: 'linear-gradient(145deg, #DCCEF5 0%, #B193E3 58%, #7A58C1 100%)',
    top: '#F8F5FF',
    side: '#6242A3',
  },
]

const SceneContainer = lazy(() => import('../components/three/SceneContainer'))
const ParticleField = lazy(() => import('../components/three/ParticleField'))
const FloatingObjects = lazy(() => import('../components/three/FloatingObjects'))

function HeroScene({ mouse }) {
  return (
    <SceneErrorBoundary fallback={null}>
      <Suspense fallback={null}>
        <SceneContainer camera={[0, 0, 6]} fov={50}>
          <ParticleField count={100} mouse={mouse} />
          <FloatingObjects mouse={mouse} />
        </SceneContainer>
      </Suspense>
    </SceneErrorBoundary>
  )
}

export default function Home() {
  const mouseRef = useRef({ x: 0, y: 0 })
  const reduceMotion = useReducedMotion()
  const [bookScale, setBookScale] = useState(1)

  useEffect(() => {
    const updateBookScale = () => {
      const width = window.innerWidth
      setBookScale(width < 640 ? 0.7 : width < 1024 ? 0.86 : 1)
    }

    updateBookScale()
    window.addEventListener('resize', updateBookScale)
    return () => window.removeEventListener('resize', updateBookScale)
  }, [])

  const handleMouseMove = (e) => {
    const x = (e.clientX / window.innerWidth - 0.5) * 2
    const y = (e.clientY / window.innerHeight - 0.5) * 2
    mouseRef.current = { x, y }
  }

  return (
    <div className="min-h-screen bg-[#F8F5FF] text-[#271C38] overflow-hidden" onMouseMove={handleMouseMove}>
      {/* Ambient background glow */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        <div
          className="absolute w-[600px] h-[600px] rounded-full opacity-10"
          style={{
            background: 'radial-gradient(circle, #E9DFFF 0%, transparent 70%)',
            top: '-10%',
            left: '-10%',
          }}
        />
      </div>

      {/* Header */}
      <motion.header
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-20 flex items-center justify-between px-6 md:px-10 py-5 bg-white/90 backdrop-blur-md border-b border-[#E8E0F2]"
      >
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#7A58C1] flex items-center justify-center shadow-xs">
            <span className="text-white font-extrabold text-sm">SS</span>
          </div>
          <span className="text-xl font-extrabold tracking-tight text-[#271C38]">StudySphere</span>
        </div>
        <div className="flex items-center gap-3">
          <Link to="/login">
            <button className="px-4 py-2 text-xs font-bold text-[#271C38] hover:text-[#7A58C1] hover:bg-[#F8F5FF] rounded-xl transition-colors">
              Log in
            </button>
          </Link>
          <Link to="/register">
            <button className="px-5 py-2 rounded-xl bg-[#7A58C1] hover:bg-[#6442A8] text-white font-bold text-xs shadow-xs transition-all">
              Get Started
            </button>
          </Link>
        </div>
      </motion.header>

      {/* Hero */}
      <section className="relative z-10 min-h-[85vh] flex flex-col items-center justify-center px-6">
        {/* 3D Scene - subtle background */}
        <div className="absolute inset-0 hidden md:block opacity-15 pointer-events-none">
          <HeroScene mouse={mouseRef} />
        </div>

        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
          {FLOATING_BOXES.map((box) => (
            <motion.div
              key={box.position}
              className={`hero-floating-box absolute ${box.position} opacity-35 sm:opacity-75`}
              initial={reduceMotion ? false : { y: 0, rotate: box.rotation }}
              animate={
                reduceMotion
                  ? { y: 0, rotate: box.rotation }
                  : { y: [0, -16, 0], rotate: [box.rotation, box.rotation + 4, box.rotation] }
              }
              transition={{
                duration: box.duration,
                delay: box.delay,
                repeat: reduceMotion ? 0 : Infinity,
                ease: 'easeInOut',
              }}
              style={{
                width: 'clamp(2rem, 5vw, 4.75rem)',
                height: 'clamp(2rem, 5vw, 4.75rem)',
                perspective: 700,
              }}
            >
              <div
                className="relative h-full w-full"
                style={{ transform: 'rotateX(-22deg) rotateY(25deg)', transformStyle: 'preserve-3d' }}
              >
                <div
                  className="absolute inset-0 rounded-[22%] border border-white/80"
                  style={{
                    background: box.front,
                    boxShadow: 'inset 5px 5px 12px rgba(255,255,255,.7), 0 16px 28px rgba(73,58,99,.18)',
                    transform: 'translateZ(8px)',
                  }}
                />
                <div
                  className="absolute -top-[10%] left-[12%] right-[8%] h-[18%] rounded-t-lg border border-white/80"
                  style={{ background: box.top, transform: 'rotateX(55deg)', transformOrigin: 'bottom' }}
                />
                <div
                  className="absolute top-[8%] -right-[10%] bottom-[8%] w-[18%] rounded-r-lg border border-white/50"
                  style={{ background: box.side, transform: 'rotateY(55deg)', transformOrigin: 'left' }}
                />
              </div>
            </motion.div>
          ))}
        </div>

        {/* Hero Text */}
        <div className="relative z-20 text-center max-w-3xl pt-10">
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, delay: 0.3, ease: [0.22, 1, 0.36, 1] }}
          >
            <h1 className="text-5xl md:text-7xl lg:text-8xl font-black tracking-tight leading-[0.98] mb-6">
              <span className="block text-[#271C38]">Study together.</span>
              <span className="block text-[#7A58C1]">Focus deeper.</span>
              <span className="block text-[#4D3F61]">Achieve more.</span>
            </h1>
          </motion.div>

          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.8 }}
            className="text-base md:text-lg text-[#4D3F61] font-bold max-w-xl mx-auto mb-10"
          >
            The playful digital campus & 3D virtual library built for students who want to study together and achieve more.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 1 }}
            className="flex items-center justify-center gap-4"
          >
            <Link to="/register">
              <button className="px-8 py-3.5 rounded-2xl bg-[#7A58C1] hover:bg-[#6442A8] text-white font-extrabold text-sm shadow-md transition-all">
                Enter Digital Campus
              </button>
            </Link>
            <Link to="/login">
              <button className="px-8 py-3.5 rounded-2xl bg-white border border-[#C9B8E8] text-[#271C38] font-extrabold text-sm hover:bg-[#E9DFFF] transition-all shadow-xs">
                Student Sign In
              </button>
            </Link>
          </motion.div>

        </div>
      </section>

      {/* Features */}
      <section className="relative z-10 py-20 px-6 md:px-10">
        <FadeIn className="text-center mb-14">
          <h2 className="text-3xl md:text-4xl font-black text-[#271C38] mb-3">
            Everything you need to <span className="text-[#7A58C1]">study together</span>
          </h2>
          <p className="text-[#4D3F61] text-sm font-bold max-w-xl mx-auto">
            A complete playful study ecosystem designed for how campus students learn.
          </p>
        </FadeIn>

        <div className="mx-auto w-full max-w-7xl py-10 sm:py-16">
          <div className="overflow-x-auto overscroll-x-contain px-3 pb-10 sm:px-6">
            <div className="mx-auto w-max min-w-full pt-8">
            <Bookshelf className="relative gap-3 border-b-[14px] border-[#B8A2E3] px-5 pb-4 shadow-[0_20px_28px_-18px_rgba(73,58,99,0.65)]">
              {BOOKS.map((book) => (
                <BookshelfItem
                  key={book.title}
                  value={book.title}
                  spineWidth={Math.round(84 * bookScale)}
                  coverWidth={Math.round(250 * bookScale)}
                  style={{
                    height: Math.round(book.height * bookScale),
                    filter: 'drop-shadow(7px 10px 8px rgba(73,58,99,.22))',
                  }}
                >
                  <BookshelfTrigger>
                    <BookshelfSpine
                      className="flex items-center justify-center rounded-l-md border px-2 py-4"
                      style={{
                        background: `linear-gradient(100deg, ${book.spine} 0%, ${book.spineHighlight} 9%, ${book.spine} 20%, ${book.spine} 78%, ${book.edge} 100%)`,
                        borderColor: book.edge,
                        boxShadow: 'inset 5px 0 8px rgba(255,255,255,.22), inset -5px 0 9px rgba(45,33,64,.18)',
                      }}
                    >
                      <span aria-hidden="true" className="absolute inset-x-3 top-3 h-px bg-white/65" />
                      <span aria-hidden="true" className="absolute inset-x-3 bottom-3 h-px bg-white/65" />
                      <span aria-hidden="true" className="absolute inset-y-5 right-1 w-[2px] rounded bg-white/70" />
                      <span className="max-h-full text-center font-serif text-xs/tight font-bold tracking-wide text-white [writing-mode:vertical-rl] [text-shadow:0_1px_2px_rgba(45,33,64,0.45)]">
                        {book.title}
                      </span>
                    </BookshelfSpine>
                    <BookshelfCover
                      className="flex flex-col justify-between rounded-r-lg border p-5 text-left"
                      style={{
                        background: `linear-gradient(140deg, ${book.coverHighlight} 0%, ${book.cover} 55%, ${book.coverShadow} 100%)`,
                        borderColor: book.edge,
                        boxShadow: 'inset 8px 0 14px rgba(255,255,255,.58), inset -8px 0 18px rgba(73,58,99,.12), 12px 16px 24px rgba(45,33,64,.18)',
                        color: '#342847',
                      }}
                    >
                      <span className="text-[9px] font-extrabold uppercase tracking-[0.24em] text-[#6242A3]">StudySphere • Feature</span>
                      <div className="my-auto py-5">
                        <span className="block font-serif text-xl font-bold leading-tight text-[#342847]">
                          {book.title}
                        </span>
                        <span className="mt-3 block h-1 w-12 rounded-full bg-[#7A58C1]" />
                        <span className="mt-4 block text-sm leading-relaxed text-[#493A63]">
                          {book.description}
                        </span>
                      </div>
                      <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#6242A3]">
                        Open to explore
                      </span>
                    </BookshelfCover>
                  </BookshelfTrigger>
                </BookshelfItem>
              ))}
            </Bookshelf>
            </div>
          </div>
        </div>
      </section>

      {/* Call to action */}
      <section className="relative z-10 py-16 px-6 md:px-10">
        <FadeIn className="text-center max-w-3xl mx-auto card-soft p-10 bg-white border-[#E8E0F2]">
          <h2 className="text-2xl md:text-3xl font-black text-[#271C38] mb-3">
            Build your study routine
          </h2>
          <p className="text-[#4D3F61] text-xs font-bold max-w-md mx-auto mb-6">
            StudySphere is where students come to focus, collaborate, and achieve their academic goals together.
          </p>
          <Link to="/register">
            <button className="px-8 py-3.5 rounded-2xl bg-[#7A58C1] hover:bg-[#6442A8] text-white font-extrabold text-xs shadow-xs transition-all">
              Start Your Study Journey
            </button>
          </Link>
        </FadeIn>
      </section>

      {/* Footer */}
      <footer className="relative z-10 border-t border-[#E8E0F2] bg-white py-6 px-6 md:px-10">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#7A58C1] flex items-center justify-center">
              <span className="text-white font-bold text-xs">SS</span>
            </div>
            <span className="text-xs font-black text-[#271C38]">StudySphere</span>
          </div>
          <div className="flex items-center gap-2">
            <p className="text-xs text-[#4D3F61] font-bold">One space to learn, connect, focus, and grow.</p>
            <a
              href="mailto:studysphere0987@gmail.com"
              className="text-xs text-[#4D3F61] font-bold underline hover underline-offset-4"
            >
              For any queries, reach us at: studysphere0987@gmail.com
            </a>
          </div>
        </div>
      </footer>
    </div>
  )
}
