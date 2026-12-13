import { useApp } from '@/state/store'

export function DataCredit() {
  const source = useApp(s => s.dataSource)
  const am = useApp(s => Object.values(s.stationsByRegion).some(dir => dir.stations.some(p => p.net === 'AM')))
  if (source === 'synthetic') return <p className="dataCredit">Simulated observations for testing. These examples describe no real incident.</p>
  if (source !== 'public') return null
  return <footer className="dataCredit">
    {am && <p>Data powered by Raspberry Shake, S.A., a citizen-science project. Please visit{' '}
      <a href="https://raspberryshake.org/" target="_blank" rel="noreferrer">raspberryshake.org</a> and join the Citizen Science Community today! DOI:{' '}
      <a href="https://doi.org/10.7914/SN/AM" target="_blank" rel="noreferrer">https://doi.org/10.7914/SN/AM</a></p>}
    <p>Regional analysis by LANScapes. Stations belong to their contributing networks. See How this works for credits.</p>
  </footer>
}
