import { useState, useEffect, useRef } from "react";

/**
 * Shows the first image by default. When hovered, cycles to the next image
 * every `intervalMs` (default 2000ms) and resets to the first image on leave.
 */
export const useHoverImageCycle = (images = [], intervalMs = 2000) => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const timerRef = useRef(null);

  const count = Array.isArray(images) ? images.length : 0;

  useEffect(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    if (isHovered && !isPaused && count > 1) {
      timerRef.current = setInterval(() => {
        setCurrentIndex((prev) => (prev + 1) % count);
      }, intervalMs);
    }

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [isHovered, isPaused, count, intervalMs]);

  useEffect(() => {
    setCurrentIndex(0);
  }, [count]);

  const onMouseEnter = () => {
    setIsHovered(true);
    setIsPaused(false);
    if (count > 1) {
      setCurrentIndex((prev) => (prev === 0 ? 1 : prev));
    }
  };

  const onMouseLeave = () => {
    setIsHovered(false);
    setIsPaused(false);
    setCurrentIndex(0);
  };

  const selectIndex = (idx) => {
    setCurrentIndex(idx);
    setIsPaused(true);
  };

  const togglePause = () => setIsPaused((prev) => !prev);

  return {
    currentIndex,
    currentImage: images[currentIndex] || images[0] || "",
    isHovered,
    isPaused,
    hasMultiple: count > 1,
    onMouseEnter,
    onMouseLeave,
    selectIndex,
    togglePause,
  };
};

export default useHoverImageCycle;
