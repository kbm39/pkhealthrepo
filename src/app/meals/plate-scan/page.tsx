'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { resizeImageToBase64 } from '@/lib/image-utils'
import HomeLink from '@/components/HomeLink'
import { dateParamDateTimeLocalValue, nowDateTimeLocalValue } from '@/components/LocalDateTime'
import DietCheckBadge from '@/components/DietCheckBadge'

type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack'
type ScanMode = 'single' | 'beforeAfter'

interface PlateItem {
  name: string
  estimatedPortion: string
  calories: number
  protein_g: number | null
  carbs_g: number | null
  fat_g: number | null
  include: boolean
}

export default function PlateScanPage() {
  const router = useRouter()
  const supabase = createClient()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const beforeInputRef = useRef<HTMLInputElement>(null)
  const afterInputRef = useRef<HTMLInputElement>(null)

  const [mode, setMode] = useState<ScanMode>('single')

  const [analyzing, setAnalyzing] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [items, setItems] = useState<PlateItem[]>([])
  const [confidenceNote, setConfidenceNote] = useState<string | null>(null)
  const [photoFile, setPhotoFile] = useState<File | null>(null)

  // Before/After mode state
  const [beforePhotoFile, setBeforePhotoFile] = useState<File | null>(null)
  const [waitingForAfter, setWaitingForAfter] = useState(false)

  const [mealType, setMealType] = useState<MealType>('breakfast')
  const [loggedAt, setLoggedAt] = useState(nowDateTimeLocalValue())

  // When opened from a past day ("+ Add for this day"), default to that date.
  useEffect(() => {
    const fromParam = dateParamDateTimeLocalValue()
    if (fromParam) setLoggedAt(fromParam)
  }, [])
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const [dietType, setDietType] = useState<string | null>(null)

  useEffect(() => {
    async function loadDiet() {
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) return
      const { data } = await supabase
        .from('profiles')
        .select('diet_type')
        .eq('id', user.id)
        .single()
      if (data?.diet_type) setDietType(data.diet_type)
    }
    loadDiet()
  }, [supabase])

  function triggerCapture() {
    fileInputRef.current?.click()
  }

  async function handlePhotoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    setScanError(null)
    setItems([])
    setConfidenceNote(null)
    setPhotoFile(file)
    setAnalyzing(true)

    try {
      const { base64, mediaType } = await resizeImageToBase64(file, 1500)
      const res = await fetch('/api/parse-plate-photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: base64, mediaType }),
      })
      const data = await res.json()

      if (!res.ok || !data.found) {
        setScanError(
          data.error ||
            data.confidenceNote ||
            "Couldn't identify any food in that photo. Try a clearer shot, or use manual entry instead."
        )
        setAnalyzing(false)
        if (fileInputRef.current) fileInputRef.current.value = ''
        return
      }

      setItems(
        data.items.map((item: Omit<PlateItem, 'include'>) => ({ ...item, include: true }))
      )
      setConfidenceNote(data.confidenceNote)
    } catch {
      setScanError("Couldn't read that photo. Try a clearer, well-lit shot of the plate.")
    }

    setAnalyzing(false)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function triggerBeforeCapture() {
    beforeInputRef.current?.click()
  }

  function handleBeforeSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setBeforePhotoFile(file)
    setWaitingForAfter(true)
    if (beforeInputRef.current) beforeInputRef.current.value = ''
  }

  function triggerAfterCapture() {
    afterInputRef.current?.click()
  }

  async function handleAfterSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || !beforePhotoFile) return

    setScanError(null)
    setItems([])
    setConfidenceNote(null)
    setAnalyzing(true)
    setWaitingForAfter(false)
    // Keep the "before" photo attached to the log entry, since it best
    // represents what the meal was.
    setPhotoFile(beforePhotoFile)

    try {
      const before = await resizeImageToBase64(beforePhotoFile, 1500)
      const after = await resizeImageToBase64(file, 1500)

      const res = await fetch('/api/parse-plate-before-after', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          beforeImage: { base64: before.base64, mediaType: before.mediaType },
          afterImage: { base64: after.base64, mediaType: after.mediaType },
        }),
      })
      const data = await res.json()

      if (!res.ok || !data.found) {
        setScanError(
          data.error ||
            data.confidenceNote ||
            "Couldn't compare those photos. Try clearer shots of both, or use manual entry instead."
        )
        setAnalyzing(false)
        setBeforePhotoFile(null)
        if (afterInputRef.current) afterInputRef.current.value = ''
        return
      }

      setItems(
        data.items.map(
          (item: {
            name: string
            startingPortion: string
            percentEaten: number
            calories: number
            protein_g: number | null
            carbs_g: number | null
            fat_g: number | null
          }) => ({
            name: item.name,
            estimatedPortion: `${item.percentEaten}% of ${item.startingPortion}`,
            calories: item.calories,
            protein_g: item.protein_g,
            carbs_g: item.carbs_g,
            fat_g: item.fat_g,
            include: true,
          })
        )
      )
      setConfidenceNote(data.confidenceNote)
    } catch {
      setScanError("Couldn't compare those photos. Try clearer, well-lit shots of both plates.")
    }

    setAnalyzing(false)
    setBeforePhotoFile(null)
    if (afterInputRef.current) afterInputRef.current.value = ''
  }

  function updateItem(index: number, field: keyof PlateItem, value: string | number | boolean) {
    setItems((prev) =>
      prev.map((item, i) => (i === index ? { ...item, [field]: value } : item))
    )
  }

  function retake() {
    setItems([])
    setConfidenceNote(null)
    setScanError(null)
    setSaveError(null)
    setBeforePhotoFile(null)
    setWaitingForAfter(false)
    if (mode === 'single') {
      triggerCapture()
    } else {
      triggerBeforeCapture()
    }
  }

  async function handleLogAll() {
    const itemsToLog = items.filter((item) => item.include)
    if (itemsToLog.length === 0) return

    setSaveError(null)
    setSaving(true)

    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      setSaveError('You need to be signed in to continue.')
      setSaving(false)
      return
    }

    // Upload the plate photo once (if present) and attach the same URL to
    // every item logged from it, so the picture shows alongside each entry.
    let photoUrl: string | null = null
    if (photoFile) {
      const ext = photoFile.name.split('.').pop() || 'jpg'
      const path = `${user.id}/${Date.now()}.${ext}`
      const { error: uploadError } = await supabase.storage
        .from('meal-photos')
        .upload(path, photoFile, { contentType: photoFile.type || 'image/jpeg' })

      if (!uploadError) {
        const { data: publicUrlData } = supabase.storage.from('meal-photos').getPublicUrl(path)
        photoUrl = publicUrlData.publicUrl
      }
      // If upload fails, we still log the meal — just without a photo attached.
    }

    for (const item of itemsToLog) {
      const { data: newFood, error: foodError } = await supabase
        .from('foods')
        .insert({
          name: item.name,
          serving_size: 1,
          serving_unit: item.estimatedPortion || 'serving',
          calories: item.calories,
          protein_g: item.protein_g,
          carbs_g: item.carbs_g,
          fat_g: item.fat_g,
          source: 'plate_scan_ai',
          created_by: user.id,
        })
        .select('id')
        .single()

      if (foodError || !newFood) {
        setSaveError(foodError?.message ?? 'Could not save one of the items.')
        setSaving(false)
        return
      }

      const { error: logError } = await supabase.from('meal_logs').insert({
        user_id: user.id,
        food_id: newFood.id,
        food_name_snapshot: item.name,
        meal_type: mealType,
        quantity: 1,
        logged_at: new Date(loggedAt).toISOString(),
        calories: item.calories,
        protein_g: item.protein_g,
        carbs_g: item.carbs_g,
        fat_g: item.fat_g,
        entry_method: 'plate_scan',
        photo_url: photoUrl,
      })

      if (logError) {
        setSaveError(logError.message)
        setSaving(false)
        return
      }
    }

    setSaving(false)
    router.push('/meals')
    router.refresh()
  }

  const totalCalories = items
    .filter((i) => i.include)
    .reduce((sum, i) => sum + (Number(i.calories) || 0), 0)

  const showCaptureButton = items.length === 0 && !analyzing

  return (
    <main className="min-h-screen bg-neutral-50 px-4 py-10">
      <div className="mx-auto w-full max-w-sm space-y-6">
        <HomeLink />
        <h1 className="text-2xl font-semibold text-neutral-900">Scan your plate</h1>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handlePhotoSelected}
          className="hidden"
        />
        <input
          ref={beforeInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleBeforeSelected}
          className="hidden"
        />
        <input
          ref={afterInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleAfterSelected}
          className="hidden"
        />

        {showCaptureButton && !waitingForAfter && (
          <div className="rounded-lg border border-neutral-200 bg-white p-6 text-center space-y-4">
            <div className="flex rounded-md border border-neutral-300 overflow-hidden text-sm">
              <button
                onClick={() => setMode('single')}
                className={`flex-1 py-2 font-medium ${
                  mode === 'single' ? 'bg-neutral-900 text-white' : 'bg-white text-neutral-700'
                }`}
              >
                Single photo
              </button>
              <button
                onClick={() => setMode('beforeAfter')}
                className={`flex-1 py-2 font-medium ${
                  mode === 'beforeAfter' ? 'bg-neutral-900 text-white' : 'bg-white text-neutral-700'
                }`}
              >
                Before &amp; After
              </button>
            </div>

            {mode === 'single' ? (
              <>
                <p className="text-sm text-neutral-700">
                  Take a photo of your meal — AI will identify each food and estimate nutrition.
                  You&apos;ll be able to review and adjust everything before logging.
                </p>
                <button
                  onClick={triggerCapture}
                  className="rounded-md bg-neutral-900 text-white text-sm font-medium px-6 py-3 hover:bg-neutral-800"
                >
                  Take photo
                </button>
              </>
            ) : (
              <>
                <p className="text-sm text-neutral-700">
                  Take a photo before eating, then another after — the app compares the two to
                  estimate how much you actually ate, rather than assuming the whole plate was
                  finished.
                </p>
                <button
                  onClick={triggerBeforeCapture}
                  className="rounded-md bg-neutral-900 text-white text-sm font-medium px-6 py-3 hover:bg-neutral-800"
                >
                  Take &quot;before&quot; photo
                </button>
              </>
            )}

            {scanError && (
              <p className="text-sm text-red-600" role="alert">
                {scanError}
              </p>
            )}
          </div>
        )}

        {waitingForAfter && (
          <div className="rounded-lg border border-neutral-200 bg-white p-6 text-center space-y-4">
            <p className="text-sm text-neutral-700">
              Got the &quot;before&quot; photo. When you&apos;re done eating (or stopping), take
              the &quot;after&quot; photo of what&apos;s left.
            </p>
            <button
              onClick={triggerAfterCapture}
              className="rounded-md bg-neutral-900 text-white text-sm font-medium px-6 py-3 hover:bg-neutral-800"
            >
              Take &quot;after&quot; photo
            </button>
            <button
              onClick={() => {
                setBeforePhotoFile(null)
                setWaitingForAfter(false)
              }}
              className="block w-full text-xs text-neutral-600 underline underline-offset-2"
            >
              Cancel
            </button>
          </div>
        )}

        {analyzing && (
          <p className="text-sm text-neutral-700 text-center py-8">
            {mode === 'beforeAfter' ? 'Comparing your before/after photos…' : 'Analyzing your plate…'}
          </p>
        )}

        {!analyzing && items.length > 0 && (
          <div className="space-y-4">
            {confidenceNote && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                {confidenceNote}
              </p>
            )}

            <div className="rounded-lg border border-neutral-200 bg-white p-5 space-y-4">
              <h2 className="text-sm font-medium text-neutral-700">
                {mode === 'beforeAfter' ? 'Estimated eaten — tap to adjust' : 'Detected items — tap to adjust'}
              </h2>

              {items.map((item, i) => (
                <div
                  key={i}
                  className={`border rounded-md p-3 space-y-2 ${
                    item.include ? 'border-neutral-200' : 'border-neutral-100 opacity-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <input
                      type="checkbox"
                      checked={item.include}
                      onChange={(e) => updateItem(i, 'include', e.target.checked)}
                      className="mt-1"
                    />
                    <div className="flex-1 space-y-2">
                      <input
                        type="text"
                        value={item.name}
                        onChange={(e) => updateItem(i, 'name', e.target.value)}
                        className="w-full font-medium text-sm text-neutral-900 border-b border-transparent focus:border-neutral-300 outline-none"
                      />
                      <input
                        type="text"
                        value={item.estimatedPortion}
                        onChange={(e) => updateItem(i, 'estimatedPortion', e.target.value)}
                        className="w-full text-xs text-neutral-600 border-b border-transparent focus:border-neutral-300 outline-none"
                        placeholder="portion size"
                      />
                      <div className="grid grid-cols-4 gap-2">
                        <div>
                          <label className="block text-[10px] text-neutral-600">cal</label>
                          <input
                            type="number"
                            value={item.calories}
                            onChange={(e) =>
                              updateItem(i, 'calories', Number(e.target.value))
                            }
                            className="w-full rounded border border-neutral-300 px-1.5 py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-neutral-600">protein</label>
                          <input
                            type="number"
                            value={item.protein_g ?? ''}
                            onChange={(e) =>
                              updateItem(i, 'protein_g', Number(e.target.value))
                            }
                            className="w-full rounded border border-neutral-300 px-1.5 py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-neutral-600">carbs</label>
                          <input
                            type="number"
                            value={item.carbs_g ?? ''}
                            onChange={(e) =>
                              updateItem(i, 'carbs_g', Number(e.target.value))
                            }
                            className="w-full rounded border border-neutral-300 px-1.5 py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-neutral-600">fat</label>
                          <input
                            type="number"
                            value={item.fat_g ?? ''}
                            onChange={(e) => updateItem(i, 'fat_g', Number(e.target.value))}
                            className="w-full rounded border border-neutral-300 px-1.5 py-1 text-xs"
                          />
                        </div>
                      </div>
                      {dietType && item.include && (
                        <DietCheckBadge
                          dietType={dietType}
                          foodName={item.name}
                          calories={item.calories}
                          protein_g={item.protein_g}
                          carbs_g={item.carbs_g}
                          fat_g={item.fat_g}
                        />
                      )}
                    </div>
                  </div>
                </div>
              ))}

              <div className="flex items-center justify-between pt-2 border-t border-neutral-100">
                <span className="text-sm font-medium text-neutral-700">Total</span>
                <span className="text-sm font-semibold text-neutral-900">
                  {Math.round(totalCalories)} cal
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-neutral-200 bg-white p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-neutral-700 mb-1">Meal</label>
                <select
                  value={mealType}
                  onChange={(e) => setMealType(e.target.value as MealType)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
                >
                  <option value="breakfast">Breakfast</option>
                  <option value="lunch">Lunch</option>
                  <option value="dinner">Dinner</option>
                  <option value="snack">Snack</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-neutral-700 mb-1">
                  Date &amp; time
                </label>
                <input
                  type="datetime-local"
                  value={loggedAt}
                  onChange={(e) => setLoggedAt(e.target.value)}
                  className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
                />
              </div>

              {saveError && (
                <p className="text-sm text-red-600" role="alert">
                  {saveError}
                </p>
              )}

              <div className="flex gap-2">
                <button
                  onClick={retake}
                  className="flex-1 rounded-md border border-neutral-300 text-neutral-700 text-sm font-medium py-2 hover:bg-neutral-50"
                >
                  Retake
                </button>
                <button
                  onClick={handleLogAll}
                  disabled={saving}
                  className="flex-1 rounded-md bg-neutral-900 text-white text-sm font-medium py-2 hover:bg-neutral-800 disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Log meal'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
