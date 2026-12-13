'use client';

import React, { useContext } from 'react';
import { AuthContext } from '../context/AuthContext';
import CancelMismatchQueue from '../components/CancelMismatchQueue';
import { ShieldAlert } from 'lucide-react';

const CancelMismatchQueuePage = () => {
    const { user } = useContext(AuthContext);

    return (
        <div className="min-h-[calc(100vh-128px)] bg-neutral-50 p-6 md:p-10 flex flex-col">


            {/* Queue component â€” fills remaining height */}
            <div className="flex-1 min-h-0">
                <CancelMismatchQueue reviewerUsername={user || 'accountant@kth'} />
            </div>
        </div>
    );
};

export default CancelMismatchQueuePage;
